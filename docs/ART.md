# Art (Wave 4)

Art is decorative and additive (D31). Layout, text and behavior of Wave 2 do not
change. Every image is optional: a missing asset or a load failure leaves exactly
the Wave 2 screen (`components/Art.tsx` hides itself on error). `alt=""`; no
meaning lives only in an image. Total `public/assets` is kept under 8 MB.

## Registry

- `lib/assets.ts` — `ASSET_BASE`, `AssetName`, `assetUrl(name)`, `avatarFor(slot)`.
- `lib/asset-sizes.ts` — **generated** by `node scripts/gen-asset-sizes.mjs`; intrinsic
  pixel size per asset plus `ASSETS_TOTAL_BYTES`.
- `components/Art.tsx` — `Art({ name, width?, height?, className? })` renders a
  lazy `<img>` with `alt=""`, `loading="lazy"`, `decoding="async"`, `draggable={false}`,
  and hides itself on `onError`.

## Mapping (strict, plan Section 11)

| Screen | Asset | Rule |
| --- | --- | --- |
| Player role card | `badges/role-sumingit` / `badges/role-imbestigador` | above the demo's role text (D25) |
| Player result | `badges/role-walang-sumingit` when `s[g] === -1`; `badges/role-maling-hinala` when the Inspector was wrong | small, beside the title |
| Player rank card | `rank/rank-up` / `rank/rank-down` when `abs(move) > 0` | next to the move chip |
| Name rows (rank card top 3, Top 10, podium) | `avatarFor(slot)` | 24 px rows, 64 px podium |
| LineView FRONT/REAR labels | `props/sign-front`, `props/sign-rear` | 28 px beside the labels |
| Host podium | `rank/crown-1..3` above the pods | pods stay CSS |
| Host screens | lobby `backdrops/bg-lobby`; memorize and galaw `backdrops/bg-lineup`; accuse `backdrops/bg-accusation`; result and final `backdrops/bg-results`; puzzle `backdrops/bg-clues` | cover, dark overlay >= 0.72 |
| Player screens | `backdrops/bg-mobile` on `.pscreen` | overlay >= 0.85 |
| Everything else | unused in v1 | do not use |

## Contrast

The plan's overlay numbers (0.72 host / 0.85 player) are not sufficient against real
artwork, and a literal dark scrim on the light player theme would both fail 4.5:1 and
change a text-only screen (D46, D47):

- Host: `linear-gradient(rgba(0,0,0,.76) ...)` plus a radial darkening to .89, i.e.
  effective alpha .80 to .89, which holds the worst 18 px screen label at ~5.45:1.
- Player `.pscreen`: the scrim is the page background colour of the matching theme at
  alpha 0.92 (light `rgba(244,241,242,.92)`, dark `rgba(21,15,17,.92)`), measured at
  4.78:1 light / 4.69:1 dark over `bg-mobile`. A missing image leaves the screen
  pixel-identical to the text-only version.

## Removability (Task 4.3)

`ASSET_BASE` can be pointed at a missing path and the app still builds and renders:
every `<Art>` returns `null` on error and no layout depends on it.
