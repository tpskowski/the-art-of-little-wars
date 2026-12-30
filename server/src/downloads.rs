//! Fetch an administrator's package without granting access to internal services.
use crate::{
    error::{Error, Result},
    packages::ARCHIVE_LIMIT,
};
use axum::{body::Bytes, http::StatusCode};
use reqwest::{
    Client, Url,
    header::{ETAG, HeaderValue, IF_NONE_MATCH, LOCATION},
    redirect::Policy,
};
use std::{net::IpAddr, time::Duration};
use tokio::{net::lookup_host, time::timeout};

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_documentation()
                || a == 0
                || a >= 224
                || matches!(
                    (a, b, c),
                    (100, 64..=127, _) | (192, 0, 0) | (192, 88, 99) | (198, 18..=19, _)
                ))
        }
        IpAddr::V6(v6) => {
            let [a, b, ..] = v6.segments();
            // Global unicast only, excluding special-purpose, documentation and 6to4.
            (0x2000..0x4000).contains(&a)
                && !matches!(
                    (a, b),
                    (0x2001, 0..=0x1ff | 0xdb8) | (0x2002, _) | (0x3fff, 0..=0xfff)
                )
        }
    }
}

fn invalid_url() -> Error {
    Error::invalid("Use a direct, public HTTPS package URL without credentials.")
}

fn failed() -> Error {
    Error(
        StatusCode::BAD_GATEWAY,
        "Could not download the package. Check the link or browse for a file.".into(),
    )
}

pub(crate) struct Validator {
    original: Url,
    destination: Url,
    tag: HeaderValue,
}

pub(crate) struct Download {
    pub bytes: Option<Bytes>,
    pub validator: Option<Validator>,
}

async fn download(original: Url, cached: Option<&Validator>) -> Result<Download> {
    let mut url = original.clone();
    // Only a direct request for the configured mirror can use local addresses.
    // A public site must not be able to redirect a check into the private network.
    let mut local = std::env::var("LW_LOCAL_PACKAGE_ORIGIN")
        .is_ok_and(|origin| origin == url.origin().ascii_serialization());
    for _ in 0..=5 {
        if !(url.scheme() == "https" || (local && url.scheme() == "http"))
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(invalid_url());
        }
        let host = url.host_str().ok_or_else(invalid_url)?;
        let port = url.port_or_known_default().ok_or_else(invalid_url)?;
        let addresses: Vec<_> = lookup_host((host.trim_matches(['[', ']']), port))
            .await
            .map_err(|_| failed())?
            .collect();
        if addresses.is_empty() || (!local && addresses.iter().any(|a| !public(a.ip()))) {
            return Err(invalid_url());
        }
        // Pin the checked DNS answers and repeat validation at every redirect.
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .resolve_to_addrs(host, &addresses)
            .user_agent("The-Art-of-Little-Wars")
            .build()
            .map_err(Error::internal)?;
        let mut request = client.get(url.clone());
        let condition = cached.filter(|v| v.original == original && v.destination == url);
        if let Some(v) = condition {
            request = request.header(IF_NONE_MATCH, v.tag.clone());
        }
        let mut response = request.send().await.map_err(|_| failed())?;
        if response.status() == StatusCode::NOT_MODIFIED {
            // If-None-Match permits weak comparisons. Require the same strong
            // validator on the 304 before using previously reviewed bytes.
            if condition.is_some_and(|v| response.headers().get(ETAG) == Some(&v.tag)) {
                return Ok(Download {
                    bytes: None,
                    validator: None,
                });
            }
            if condition.is_none() {
                return Err(failed());
            }
            response = client.get(url.clone()).send().await.map_err(|_| failed())?;
        }
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(LOCATION)
                .and_then(|h| h.to_str().ok())
                .ok_or_else(failed)?;
            let next = url.join(location).map_err(|_| invalid_url())?;
            local &= next.origin() == url.origin();
            url = next;
            continue;
        }
        if !response.status().is_success() {
            return Err(Error(
                StatusCode::BAD_GATEWAY,
                format!(
                    "Package download returned HTTP {}.",
                    response.status().as_u16()
                ),
            ));
        }
        let too_large = || Error::invalid("The archive exceeds 24 MiB.");
        if response
            .content_length()
            .is_some_and(|n| n > ARCHIVE_LIMIT as u64)
        {
            return Err(too_large());
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| failed())? {
            if data.len() + chunk.len() > ARCHIVE_LIMIT {
                return Err(too_large());
            }
            data.extend_from_slice(&chunk);
        }
        let validator = response
            .headers()
            .get(ETAG)
            .filter(|h| {
                let b = h.as_bytes();
                b.len() >= 2
                    && b.first() == Some(&b'"')
                    && b.last() == Some(&b'"')
                    && b[1..b.len() - 1]
                        .iter()
                        .all(|&x| x == 0x21 || (0x23..=0x7e).contains(&x) || x >= 0x80)
            })
            .map(|tag| Validator {
                original,
                destination: url,
                tag: tag.clone(),
            });
        return Ok(Download {
            bytes: Some(Bytes::from(data)),
            validator,
        });
    }
    Err(failed())
}

pub async fn package(input: &str, cached: Option<&Validator>) -> Result<(Download, String)> {
    if input.len() > 4096 {
        return Err(invalid_url());
    }
    let mut url = Url::parse(input).map_err(|_| invalid_url())?;
    url.set_fragment(None);
    // Retain the supplied link. A redirect may be temporary or version-specific.
    let data = timeout(Duration::from_secs(30), download(url.clone(), cached))
        .await
        .map_err(|_| failed())??;
    Ok((data, url.to_string()))
}
