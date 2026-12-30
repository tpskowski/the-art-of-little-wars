# Artwork

The [infantry](../modules/little-wars/assets/Infantry.svg), [cavalry](../modules/little-wars/assets/Cavalry.svg) and [gun](../modules/little-wars/assets/Gun.svg) are the original vector figures prepared for the Little Wars sample. The module implements the ledger, parade ground and muster sheet designs from that handoff. The red and blue uniforms use the same vector outlines.

The [host frontispiece](../client/public/frontispiece.png) was created with the built-in image generation tool for the setup, sign-in and empty-library views. It is separate from the game packages.

## Library covers

The newest enabled, available game release supplies the [optional card and banner](../sdk/README.md#library-artwork). The host supplies the frame and active list count. See the [desktop](mockups/systems.jpg) and [phone](mockups/systems-mobile.jpg) previews for badge placement. With no card, the library overlays the manifest title on the banner or generic frontispiece.

### Card source files

Keep the standalone logo, original background, editable `index.html`, finished title JPEG and `preview.jpg` in the game's own `docs/library-card/` directory. Little Wars lives in this repository, so its [card sources](library-card/) sit outside the directory that the SDK packs. The same convention works for the four sibling repositories.

| Repository | Logo | Background | Finished card |
| --- | --- | --- | --- |
| `the-art-of-little-wars` | [logo.svg](library-card/logo.svg) | [img-052b.jpg](library-card/img-052b.jpg) | [card.jpg](../modules/little-wars/assets/library/card.jpg) |
| `alw-battlefleet-gothic` | `battlefleet-gothic.png` | `ship.png` | `battlefleet-gothic.jpg` |
| `alw-horus-heresy` | `HeresyGame_Logo.png` | `scene.png` | `horus-heresy.jpg` |
| `alw-legions-imperialis` | `logo.png` | `scene.png` | `legions-imperialis.jpg` |
| `alw-old-world` | `logo.png` | `ToW_Hero_Desktop.jpg` | `old-world.jpg` |

To update a card, open its local `index.html#art` with at least 750 × 508 CSS pixels available. Capture the card at 750 × 508 without the frame or count. Stage the finished JPEG as `assets/library/card.jpg` in a new game release. Optionally stage a separate `assets/library/banner.jpg` for the system page. Open `index.html` without the fragment to test the badge.

### Sources

The [Little Wars title card](../modules/little-wars/assets/library/card.jpg) uses [figure 5a, the red cavalry charging the blue guns](https://www.gutenberg.org/files/3691/3691-h/images/img-052b.jpg), from the Battle of Hook's Farm in [H. G. Wells's Little Wars](https://www.gutenberg.org/files/3691/3691-h/3691-h.htm). The [interactive sample](library-card/index.html) crops the scan margins and applies a sepia tint in CSS. The [SVG wordmark](library-card/logo.svg) was designed for this card. The [preview](library-card/preview.jpg) shows three forces.

The Battlefleet Gothic title card is a 750 × 508 browser export of the sample in `alw-battlefleet-gothic/docs/library-card/`. It uses the supplied ship image and the transparent logo embedded on page one of *Battlefleet Gothic Remastered Official Rulebook*. The subtitle is separate in the PDF and was omitted. Public redistribution rights for these two supplied assets are unconfirmed.

The Horus Heresy title card is a 750 × 508 browser export of the sample in `alw-horus-heresy/docs/library-card/`. It layers the supplied `HeresyGame_Logo.png` over the supplied Warhammer Community illustration. The module provides the Battle Group labels from version 0.1.1. Public redistribution rights for the illustration and logo are unconfirmed.

The Legions Imperialis title card is a 750 × 508 browser export of the sample in `alw-legions-imperialis/docs/library-card/`. The supplied transparent logo sits above the Titans in the supplied battlefield image. The module provides the capitalized Army and Armies labels from version 0.1.3. Public redistribution rights for the image and logo are unconfirmed.

The Old World title card is a 750 × 508 browser export of the sample in `alw-old-world/docs/library-card/`. It places the supplied logo at lower left on the [original desktop banner](https://images.ctfassets.net/ps7sveckw0ws/3nDgruOpyTi2011YBr3aTq/043861c3bbaec6e89cdb03bb550d2c03/ToW_Hero_Desktop.jpg) from [Start Warhammer](https://start-warhammer.com/theoldworld/). The site's shadow overlay is omitted. Public redistribution rights for the image and logo are unconfirmed.

The four game repositories each store their system-page illustration as `docs/library-card/banner.jpg`. Starting with host 0.1.5 the banner uses the game card’s background with a separate transparent logo on the left. The host crops and fades the scene responsively. Earlier JPEGs came from one illustrated sheet made with the built-in image generation tool. Little Wars uses the generic frontispiece on its system page.

<details>
<summary>Library illustration prompt</summary>

> Use case: illustration-story. Create ONE wide 2:1 landscape full-bleed decorative endpaper for a collector's edition tabletop wargaming book, printed as a 2x2 sheet of FOUR equal cinematic panoramas. The four abutting illustrations fill their quadrants to the edges, with hard cuts exactly halfway across and down the image. Absolutely NO gutters, no framing, no typography, no symbols, no lettering, no logos. All original designs. Magnificent late Victorian hand-inked narrative adventure engravings, delicately crosshatched with deep blue-black contours, vibrant yet weathered color lithography over warm ivory paper. Superb bold readable silhouettes, atmospheric layered depth and brightness. No photorealism. Each panel should have its large focal subject centered in the central horizontal band for cropping, full-color all the way to the edges.
>
> TOP LEFT: Beyond the clouds, in a deep midnight petrol-blue starlit cosmos, an enormous ornate BRASS AND STEEL SPACE DREADNOUGHT, long horizontal ribbed flanks bristling with gunports, cathedral spires and glowing warm windows, at dynamic three-quarter angle with large sharp prow pointing towards the lower left, accompanied by two much smaller escort spacecraft. Pale luminous enormous crescent planet behind on right, stars and wispy ochre nebulae.
>
> TOP RIGHT: A monumental battle-worn knight commander in original massive crimson futuristic industrial exosuit armor with bronze trim and fully enclosed angular steel helmet with a narrow visor, upper body in close-up in right half, turned towards the left, long red cloak and tattered scarlet battle standards billowing behind him. Distant armored ranks with lances and towers in burning orange haze under cream sky.
>
> BOTTOM LEFT: A convoy of huge olive-green armored landships with riveted steel treads, broad turrets and long cannon, leading tank in foreground pointing to right, tall distant bipedal walking siege machines disappearing into dust beyond, tiny marching military columns, dark plume of smoke in a luminous ochre-yellow sky, hills in grey-blue distance.
>
> BOTTOM RIGHT: A gorgeous medieval fantasy scene with a mounted knight in silver plate on a chestnut warhorse in the left foreground seen from behind in profile with deep blue cape, carrying a lance with billowing blue and gold pennant, looking across a green pine valley to a towering many-spired hilltop castle on the right in the sun. Muted jade green and blue mountains, illuminated warm cream clouds.
>
> Lush, finely detailed, beautiful compositions like classic printed storybook plates, color-blocked and graphic. No caption, no panel gaps and no vignette.

</details>

## Frontispiece prompt

> Use case: illustration-story. Asset for the frontispiece of an Edwardian tabletop wargaming roster book. Create a gorgeous 4:3 landscape, richly hand-inked color lithograph vignette on warm light ivory paper. The focal point is a vintage painted tin toy lancer in a scarlet tunic and dark shako with a dark plume, riding a handsome warm chestnut horse, holding a very long upright lance with a waving scarlet and cream forked pennant, facing toward the right. Clearly a small painted metal toy on a thin green oval plinth. To his left a row of four miniature marching scarlet toy infantry in profile with upright rifles on plinths, to the right one miniature olive limber field gun with brass spoked wheels, receding in scale. He is the tallest and much larger than the other toys. In the middle distance a toy English village church with steeple, a few dark green conifers, a stone bridge, pale rolling hills in fine stipple and woodcut lines. Patchy fine grass hatches under their bases on the tabletop. Strong distinctive engraved linework, subtle halftoning in shadows, red and dark blue ink with restrained sage green and antique ochre, period printed book plate collectible quality, not photographic. Graceful crisp silhouette of horse and rider, beautiful details and lively period charm. One coherent illustration with very minimal sky. Leave the outer edges of the vignette clean and entirely blank warm ivory, trailing off naturally to untouched paper on every side, no frame. Subjects fully inside the picture. No words, letters, logos, badges, watermarks, titles, borders, book, page folds or printed UI.

The client bundles [EB Garamond](../client/public/EB-Garamond-LICENSE.txt) for headings and list names, [Source Serif 4](../client/public/Source-Serif-4-LICENSE.txt) for the frontispiece and [Source Sans 3](../client/public/Source-Sans-3-LICENSE.txt) for controls and data. All three are local Fontsource packages.

The Ivory and Umber themes share a [paper texture](../client/src/paper.svg), [crossed swords and laurel](../client/src/laurel.svg) and [divider](../client/src/flourish.svg). The host draws these on its own surfaces. Modules continue to receive `light` or `dark` and supply their own artwork.
