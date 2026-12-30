//! A process serves one verified release pair. Only immutable package data
//! survives a job. Each rules invocation gets a fresh QuickJS runtime.
use crate::packages::{self, Inventory, Manifest};
use rquickjs::{
    Context, Function, Module, Object, Runtime,
    loader::{BuiltinResolver, Loader},
};
use serde_json::{Value, json};
use std::{
    cell::OnceCell,
    collections::BTreeMap,
    fs,
    io::{self, Read, Write},
    path::Path,
    process::Stdio,
    rc::Rc,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::{Child, Command},
};

pub(crate) struct Package {
    scripts: BTreeMap<String, String>,
    entry: String,
    catalog: String,
}

impl Package {
    pub fn read(
        dir: &Path,
        manifest: &Manifest,
        inventory: &Inventory,
        enabled: bool,
    ) -> Option<Self> {
        let read = |name: &str| {
            if !packages::safe_path(name) {
                return None;
            }
            let bytes = fs::read(dir.join(name)).ok()?;
            if packages::hash(&bytes) != *inventory.get(name)? {
                return None;
            }
            String::from_utf8(bytes).ok()
        };
        let mut scripts = BTreeMap::new();
        if enabled {
            for name in inventory
                .keys()
                .filter(|s| s.ends_with(".mjs") || s.ends_with(".js"))
            {
                scripts.insert(name.clone(), read(name)?);
            }
        }
        Some(Self {
            scripts,
            entry: manifest.rules.clone(),
            catalog: read(&manifest.catalog)?,
        })
    }

    pub fn size(&self) -> usize {
        self.catalog.len() + self.scripts.values().map(String::len).sum::<usize>()
    }
}

// Length-prefixed frames. Workers request imported scripts by inventory index,
// never a filesystem path. The high bit distinguishes requests from results.
const REQUEST: u32 = 1 << 31;
const MAX_RESULT: usize = 3 * 1024 * 1024;
// The source inspection reads one catalog. Migration also parses and clones
// the previous catalog. Keep small jobs at five seconds and bound large ones.
fn rules_budget(catalog_bytes: usize) -> Duration {
    let extra = (catalog_bytes / (1024 * 1024)).min(5) as u64;
    Duration::from_secs(5 + 5 * extra)
}

fn frame() -> Option<Vec<u8>> {
    let mut input = io::stdin().lock();
    let mut len = [0; 4];
    input.read_exact(&mut len).ok()?;
    let len = u32::from_be_bytes(len) as usize;
    if len > packages::ARCHIVE_LIMIT {
        return None;
    }
    let mut bytes = vec![0; len];
    input.read_exact(&mut bytes).ok()?;
    Some(bytes)
}

struct Script {
    index: u32,
    bytes: OnceCell<Vec<u8>>,
}
impl Script {
    fn bytes(&self) -> Option<&[u8]> {
        if self.bytes.get().is_none() {
            let mut out = io::stdout().lock();
            out.write_all(&(REQUEST | self.index).to_be_bytes()).ok()?;
            out.flush().ok()?;
            self.bytes.set(frame()?).ok()?;
        }
        self.bytes.get().map(Vec::as_slice)
    }
}
#[derive(Clone)]
struct Scripts(Rc<BTreeMap<String, Script>>);
impl Loader for Scripts {
    fn load<'js>(
        &mut self,
        ctx: &rquickjs::Ctx<'js>,
        path: &str,
    ) -> rquickjs::Result<Module<'js, rquickjs::module::Declared>> {
        let bytes = self
            .0
            .get(path)
            .and_then(Script::bytes)
            .ok_or_else(|| rquickjs::Error::new_loading(path))?;
        Module::declare(ctx.clone(), path, bytes)
    }
}

struct Rules {
    scripts: Scripts,
    entry: String,
    catalog: String,
}
impl Rules {
    fn receive(next: &mut u32) -> Option<Self> {
        let (entry, names): (String, Vec<String>) = serde_json::from_slice(&frame()?).ok()?;
        let scripts = names
            .into_iter()
            .map(|name| {
                let index = *next;
                *next += 1;
                (
                    name,
                    Script {
                        index,
                        bytes: OnceCell::new(),
                    },
                )
            })
            .collect();
        Some(Self {
            entry,
            scripts: Scripts(Rc::new(scripts)),
            catalog: String::from_utf8(frame()?).ok()?,
        })
    }

    fn run(&self, input: Value, previous: &str) -> Option<String> {
        let rt = Runtime::new().ok()?;
        rt.set_memory_limit(128 * 1024 * 1024);
        rt.set_max_stack_size(512 * 1024);
        let until = Instant::now() + rules_budget(self.catalog.len() + previous.len());
        rt.set_interrupt_handler(Some(Box::new(move || Instant::now() > until)));
        let mut resolver = BuiltinResolver::default();
        for name in self.scripts.0.keys() {
            resolver.add_module(name);
        }
        rt.set_loader(resolver, self.scripts.clone());
        let ctx = Context::full(&rt).ok()?;
        ctx.with(|ctx| {
            // A pure URL parser for rules using schema validators. No I/O.
            let check_url =
                Function::new(ctx.clone(), |s: String| reqwest::Url::parse(&s).is_ok()).ok()?;
            ctx.globals()
                .set("URL", rquickjs::Object::new(ctx.clone()).ok()?)
                .ok()?;
            ctx.globals()
                .get::<_, Object>("URL")
                .ok()?
                .set("canParse", check_url)
                .ok()?;
            ctx.eval::<(), _>(include_str!("worker.js")).ok()?;
            ctx.eval::<(), _>(include_str!("worker-sdk.js")).ok()?;
            let run: Function = ctx.globals().get("runRules").ok()?;
            let rules: Object = Module::import(&ctx, self.entry.as_str())
                .ok()?
                .finish()
                .ok()?;
            run.call::<_, String>((rules, input.to_string(), self.catalog.as_str(), previous))
                .ok()
        })
    }
}

fn execute(source: &Rules, target: &Rules, from: &Value, job: &[u8]) -> Option<String> {
    let (document, summary): (Value, Value) = serde_json::from_slice(job).ok()?;
    let before: Value = if source.scripts.0.is_empty() {
        json!({"status":summary["status"],"cost":summary["cost"],"summary":summary,"findings":[],"disabled":true})
    } else {
        let report = source.run(json!({"document":document}), "")?;
        serde_json::from_str(&report).ok()?
    };
    target.run(
        json!({"from":from,"document":document,"before":before}),
        &source.catalog,
    )
}

fn serve() -> Option<()> {
    let mut next = 0;
    let source = Rules::receive(&mut next)?;
    let target = Rules::receive(&mut next)?;
    let from = serde_json::from_slice(&frame()?).ok()?;
    while let Some(job) = frame() {
        let result = execute(&source, &target, &from, &job)
            .filter(|s| s.len() <= MAX_RESULT)
            .unwrap_or_default();
        let mut out = io::stdout().lock();
        out.write_all(&(result.len() as u32).to_be_bytes()).ok()?;
        out.write_all(result.as_bytes()).ok()?;
        out.flush().ok()?;
    }
    Some(())
}

pub fn main() -> bool {
    serve().is_some()
}

pub(crate) struct Worker {
    child: Option<Child>,
    pub starts: usize,
}
impl Worker {
    pub fn new() -> Self {
        Self {
            child: None,
            starts: 0,
        }
    }

    async fn send(child: &mut Child, bytes: &[u8]) -> Option<()> {
        let pipe = child.stdin.as_mut()?;
        pipe.write_u32(bytes.len().try_into().ok()?).await.ok()?;
        pipe.write_all(bytes).await.ok()
    }

    async fn exchange(
        &mut self,
        source: &Package,
        target: &Package,
        from: &Value,
        job: &[u8],
    ) -> Option<Vec<u8>> {
        if self.child.is_none() {
            let mut cmd = Command::new(std::env::current_exe().ok()?);
            #[cfg(windows)]
            cmd.creation_flags(0x08000000);
            let mut child = cmd
                .arg("--migration-worker")
                .env_clear()
                .kill_on_drop(true)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .ok()?;
            self.starts += 1;
            for package in [source, target] {
                let header = serde_json::to_vec(&(
                    &package.entry,
                    package.scripts.keys().collect::<Vec<_>>(),
                ))
                .ok()?;
                Self::send(&mut child, &header).await?;
                Self::send(&mut child, package.catalog.as_bytes()).await?;
            }
            Self::send(&mut child, &serde_json::to_vec(from).ok()?).await?;
            self.child = Some(child);
        }
        let child = self.child.as_mut()?;
        Self::send(child, job).await?;
        loop {
            let out = child.stdout.as_mut()?;
            let n = out.read_u32().await.ok()?;
            if n & REQUEST != 0 {
                let script = source
                    .scripts
                    .values()
                    .chain(target.scripts.values())
                    .nth((n & !REQUEST) as usize)?;
                Self::send(child, script.as_bytes()).await?;
            } else {
                if n as usize > MAX_RESULT {
                    return None;
                }
                let mut data = vec![0; n as usize];
                out.read_exact(&mut data).await.ok()?;
                return Some(data);
            }
        }
    }

    pub async fn convert(
        &mut self,
        source: &Package,
        target: &Package,
        from: &Value,
        document: Value,
        summary: Value,
    ) -> Option<Vec<u8>> {
        let job = serde_json::to_vec(&(document, summary)).ok()?;
        // Allow both bounded invocations plus process startup and pipe I/O.
        let timeout = rules_budget(source.catalog.len())
            + rules_budget(source.catalog.len() + target.catalog.len())
            + Duration::from_secs(5);
        match tokio::time::timeout(
            timeout,
            self.exchange(source, target, from, &job),
        )
        .await
        {
            Ok(Some(bytes)) => (!bytes.is_empty()).then_some(bytes),
            _ => {
                // A timeout or broken pipe loses framing. Restart for the next list.
                self.child = None;
                None
            }
        }
    }
}
