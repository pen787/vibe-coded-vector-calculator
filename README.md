# Resultant — vector workbench

A local-first vector calculator with a linked 2D/3D graph, draggable vector handles with snap steps, and transformation matrices. Type calculations in a sheet, see every valid vector plotted as an arrow, and select either side to highlight the other.

![Resultant showing a 2D vector addition with projection, angle, and dot product](docs/screenshot-2d.png)

![Resultant showing the 3D mechanics example with cross product, angle, and an axis gizmo](docs/screenshot-3d.png)

![Resultant showing a parameter-driven rotation matrix transforming a vector](docs/screenshot-transform.png)

## What it does

- **Typed vector math** — 2D and 3D vectors, scalar multiplication and division, dot and cross products, magnitude, unit vectors, angles, projections, and components.
- **Transformation matrices** — 2×2, 3×3, and 4×4 matrices (plus rectangular products) with multiplication, determinants, transposes, inverses, and constructors for identity, rotation, scaling, translation, and shear. Apply them to vectors with `M * v` or `transform(M, v)`; results plot like any other vector, and parameters inside a matrix animate the transform live.
- **Linked 2D + 3D graph** — every definition is 2D or 3D. Switching views never rewrites expressions. 2D vectors sit on `z = 0` in 3D; 3D items hidden in 2D are called out with a notice.
- **Drag handles and gizmos** — numeric vector tips show circular handles in 2D that drag freely on the plane, and a selected numeric vector gets an X/Y/Z axis gizmo in 3D. Snap to a configurable step, use presets (`0.1`, `0.25`, `0.5`, `1`, `2`) or a custom value, or turn snapping off. Dependent vectors and projections update live, and a whole drag is one undo step.
- **Symbolic calculations with adjustable parameters** — parameters stay symbolic in results and formulas while sliders substitute numeric values for the graph. For example, `f = t * a` displays `(3t, t)` alongside `≈ (7.5, 2.5)`.
- **Tail-to-tail addition** — anchors let a vector start at the tip of another vector, so `a`, `b` after `a`, and `a + b` show the triangle rule. Anchor loops are rejected.
- **Vector fields** — 2D fields are sampled across the visible plane; 3D fields can be shown on coordinate-plane slices (`XY`, `XZ`, `YZ`) or as a sparse volume lattice. Controls cover density, domain radius, normalized lengths, and magnitude coloring.
- **Saved workspaces** — autosaved to IndexedDB, with undo/redo, templates, duplicate/delete, import/export, and restoration of the last active workspace.
- **Exports** — 1600×1000 PNG for both views, scalable SVG for 2D, CSV of evaluated results, and re-importable workspace JSON. Image backgrounds can be paper, white, or transparent, and framing can fit-all or keep the current view.
- **Direct manipulation** — pan/zoom in 2D; orbit/pan/zoom and camera presets in 3D; click arrows to select their rows; hover highlights; keyboard-accessible controls and a screen-reader graph summary.

## Quick start

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. The first launch seeds four example workspaces: **2D playground**, **3D mechanics**, **Vortex field**, and **Transform lab**.

```bash
npm run build     # type-check and build a static bundle in dist/
npm run preview   # serve the production build at http://127.0.0.1:4173
```

The app is a static single-page bundle and can be hosted on any static file host. Nothing is sent to a server; all calculations and storage happen in the browser.

## Deploy to GitHub Pages

The repository includes `.github/workflows/deploy.yml`, and the Vite build uses relative asset URLs (`base: "./"`). The same build works at `https://<username>.github.io/`, at a project page `https://<username>.github.io/<repo>/`, and behind a custom domain. No base-path edits are needed for a differently named repository.

1. Create an empty repository on GitHub (for example `vector-calculator`). Don't initialize it with a README if you want to push this folder directly.
2. Initialize git and push this folder (it is not a git repository yet):

   ```bash
   git init -b main
   git add .
   git commit -m "Build Resultant vector calculator"
   git remote add origin https://github.com/<username>/<repo>.git
   git push -u origin main
   ```

3. In the GitHub repository, open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
4. The push runs **Deploy to GitHub Pages**. If the workflow ran before Pages was enabled and failed, open **Actions → Deploy to GitHub Pages → Run workflow** (or push another commit). The workflow installs with `npm ci`, runs the unit tests, builds `dist/`, uploads it as a Pages artifact, and deploys it.
5. Open `https://<username>.github.io/<repo>/`. To use a custom domain, set it under **Settings → Pages → Custom domain**; the build does not need to change.

Notes:

- Pushes to `main` or `master` trigger deployment, and `workflow_dispatch` allows manual runs from the Actions tab.
- E2E tests are not part of the deploy workflow because they require downloading Playwright's Chromium. Run `npm run test:e2e` locally or add a separate CI job.
- `public/.nojekyll` is included so the built artifact is served as-is.
- Workspaces are stored in each visitor's browser (IndexedDB); publishing does not upload or sync anyone's calculations.

## Calculation syntax

Each row has a name (left-hand side) and an expression:

```text
a = (2, 1, 0)
b = (0, 1, 2)
c = 2a - b
theta = angle(a, b)
p = proj(c, a)
F(x, y, z) = (-y, x, 0)

t = 1.5                    // adjustable parameter
u = (t, 2t, 0)             // symbolic (t, 2t, 0), numeric (1.5, 3, 0)

M = [[0, -1], [1, 0]]      // 2×2 matrix
w = M * u                  // transformed vector
```

| Syntax | Meaning |
| --- | --- |
| `(1, 2)` / `(1, 2, 3)` | 2D or 3D vector |
| `a + b`, `a - b`, `-a` | Vector addition, subtraction, negation |
| `2a`, `a / 2` | Scalar multiplication and division |
| `dot(a, b)` | Dot product |
| `cross(a, b)` | Cross product — 3D vector, or scalar in 2D |
| `norm(v)`, `magnitude(v)`, `abs(v)` | Magnitude |
| `unit(v)`, `normalize(v)` | Unit vector |
| `angle(a, b)` | Angle in degrees or radians (Plot settings) |
| `proj(u, v)`, `projection(u, v)` | Vector projection of `u` onto `v` |
| `comp(u, v)`, `component(u, v)` | Scalar component of `u` along `v` |
| `F(x, y) = ...` / `F(x, y, z) = ...` | 2D or 3D vector field |
| `[[1, 2], [3, 4]]` | Matrix literal (2–4 rows and columns; rows must be equal length) |
| `M * v`, `transform(M, v)`, `apply(M, v)` | Apply a matrix to a vector |
| `M * N`, `M + N`, `-M`, `M / 2` | Matrix product, sum, difference, negation, scalar scaling |
| `det(M)`, `transpose(M)`, `inv(M)` | Determinant, transpose, inverse |
| `identity(2)`, `rotation(angle)` | Identity (size 2–4) and 2×2 rotation (workspace angle unit) |
| `translate(dx, dy)` | 3×3 affine translation matrix for 2D points |
| `scale(sx, sy)` / `scale(sx, sy, sz)` | 2×2 or 3×3 scaling matrix |
| `shear(kx, ky)` | 2×2 shear matrix |
| `sin`, `cos`, `tan`, `sqrt`, `abs`, `log`, `exp`, `min`, `max`, … | Scalar functions in components |

Rules worth knowing:

- Operands of `+`, `-`, `dot`, `cross`, `angle`, `proj`, and `comp` must have the same dimension.
- Vector × vector is rejected; use `dot` or `cross`. Scalar × vector works with or without `*` (`2a` or `2 * a`).
- Field arguments must be exactly `(x, y)` or `(x, y, z)`. Fields return a vector of the same dimension and are plotted directly rather than called in other expressions.
- Names are unique and some are reserved (`pi`, `e`, function names, etc.). Renaming a vector or parameter rewrites plain-name references in other rows, but never rewrites a field's own coordinate.
- **Matrix × vector rules:** a 2×2 matrix transforms a 2D vector and a 3×3 matrix transforms a 3D vector as linear maps. Rectangular products work when columns match vector dimension and the result has 2 or 3 rows. A 3×3 matrix applied to a 2D vector, or a 4×4 matrix applied to a 3D vector, is treated as a homogeneous affine transform (`[x, y, 1]` or `[x, y, z, 1]`) with perspective division; a zero `w` is reported as a domain error. Put the matrix first — `v * M` is rejected in favour of `M * v` or `transform(M, v)`.
- Matrix literals may also be written with nested tuples, since `((1, 2), (3, 4))` normalizes to `[[1, 2], [3, 4]]`.
- Errors are local to a row and its dependents; unrelated vectors continue to evaluate and plot.
- Results are symbolic and simplified on a best-effort basis. Matrix entries are simplified individually; constant-only entries that evaluate to floating residues near zero or an integer are displayed cleanly (for example `rotation(90)` shows `[[0, -1], [1, 0]]`). If simplification cannot help, the app falls back to a numeric or unsimplified form.

## Graph controls

| Area | 2D | 3D |
| --- | --- | --- |
| Move view | Drag to pan, wheel to zoom at cursor, double-click to fit | Drag to orbit, scroll to zoom, right-drag to pan |
| Toolbar | Gizmos toggle, zoom in/out, Fit | Iso / Top / Front / Side presets, Gizmos toggle, Fit |
| Select | Click an arrow or its pill; click empty space to clear | Click an arrow or its dot; click empty space to clear |
| Move a vector | Drag its colored tip handle; dashed guides and a value pill show the snapped point | Select a numeric vector, then drag the X (coral), Y (green), or Z (blue) gizmo arrow |
| Overlays | Cursor / snapped tip readout, field magnitude legend | Camera hint, gizmo tooltip, field magnitude legend |

**Handles and snapping**

- Only rows whose right-hand side is a plain numeric tuple such as `(3, 1)` or `(-1, 2, 0)` get a handle. Derived vectors (`a + b`, `proj(b, a)`, `M * v`), fields, scalars, parameters, and matrices do not; they move as their inputs move. In the **Transform lab** workspace you can drag `v` and watch `w = M * v` follow.
- The snap step rounds the dragged world point to the nearest multiple of the step (so an anchored vector's tip lands on the same grid). Use a preset or type any value from `0.001` to `1000`; switch **Snap to step** off for free dragging.
- Handles exist in both 2D and 3D. In 3D, axes nearly parallel to the camera are hidden (for example Z in Top view) so they do not block the other axes. The gizmo keeps a constant screen size while orbiting/zooming and shows a live tuple while dragging.
- Dragging updates the expression in place (`(4.5, 2.5)`); every pointer move in one drag shares a single undo step, and clicking a handle without moving does not create history.
- Use the stage toolbar's **Gizmos** button or **Plot settings → Drag handles** to hide/show handles.

**Plot settings** in the sidebar also control angle units, 2D component guides, and vector-field sampling. Each vector row can be shown/hidden, recolored, and anchored after another vector. Arrow labels avoid overlapping both in 2D (greedy pill placement) and 3D (screen-space collision resolution recalculated as the camera moves); in 3D the selected vector's pill steps aside for its axis gizmo. Use the **+ Matrix** button in the calculation sheet to add a 2×2 identity (or 3×3 in 3D view) and edit it into any transformation.

## Data, privacy, and sharing

- Workspaces are stored in **IndexedDB** under `resultant-vector-calculator`. The last opened workspace id is remembered in `localStorage`.
- The app is local-first: there are no accounts, analytics, or network requests after the bundle loads. Fonts, KaTeX CSS, and assets are bundled.
- A workspace is portable as JSON. **Export → Workspace JSON** writes every definition, anchor, view, and plot setting; the Workspaces panel's import button validates the file, assigns fresh ids, and remaps anchors before opening it.
- Expression evaluation walks a whitelisted mathjs AST; strings are never passed to JavaScript `eval`. Imported JSON is validated with Zod, duplicate row ids are rejected, and dangling anchors or bad parameter ranges are repaired.

## Architecture

```text
src/
  math/engine.ts          Pure typed evaluator: parsing, vector/matrix algebra, guards, simplification, fields
  lib/gizmo.ts            Tuple literal parsing/formatting and step snapping for drag handles
  plot/plotData.ts        Derived vector/field plot model, anchors, editable flags, fit bounds
  plot/render2d.ts        2D display list shared by Canvas and SVG exporters
  plot/Plot2D.tsx         Canvas interaction: pan, zoom, hover, hit testing, export handle
  plot/Plot3D.tsx         Lazy-loaded Three.js scene: arrows, instanced fields, labels, picking, export
  store/useAppStore.ts    Zustand document store: editing, history, workspaces, import/export
  lib/                    Templates, IndexedDB, Zod schema, CSV/JSON/download helpers
  components/             Top bar, sidebar, calculation sheet, rows, export dialog, math rendering
```

The data flow is one-directional:

1. A workspace stores only source text, parameters, colors, anchors, and presentation settings.
2. `evaluateWorkspace` builds a cached, cycle-checked calculation graph with typed values, symbolic forms, numeric values, and errors.
3. `buildPlotData` resolves tail-to-tail origins and filters items for the active view.
4. `Plot2D` / `Plot3D` render from that model and report selection back to the store. Exporters consume the same model, so exported labels, colors, and fields match the screen.

Key implementation choices:

- **Math:** mathjs supplies parsing, scalar functions, and simplification; a custom typed layer expands vector and matrix operations componentwise and evaluates a restricted AST. Tuple syntax `(a, b)` is normalized to arrays after function-call parentheses are recognized. Matrices are represented as 2–4 dimensional grids of scalar AST nodes; multiplication, cofactor-expansion determinants, and adjugate inverses are built symbolically.
- **Domain guards:** normalization, division, angles, projections, affine `w` coordinates, and matrix inverses attach explicit guards, so errors like `unit((0, 0))`, a zero homogeneous coordinate, or `inv` of a singular matrix produce clear messages rather than `NaN`.
- **Gizmo drags:** a pointer drag calls `beginGizmoDrag`/`endGizmoDrag` in the store so all live expression updates share one undo snapshot. 2D uses Canvas hit testing around vector tips; 3D uses a capture-phase hit test on axis meshes so OrbitControls and click-selection never compete with an active drag.
- **2D rendering:** native Canvas with a display-list intermediate; SVG export serializes the same scene at a higher output size. A 2× logical export scale keeps labels and strokes readable at 1600×1000.
- **3D rendering:** raw Three.js (no React renderer) with `requestAnimationFrame`, instanced field glyphs, label textures, and on-demand rebuilds. Label collision layout runs each frame in screen space, so it works from every orbit angle.
- **Code splitting:** Three.js and the 3D scene load only when the 3D view is first opened (`React.lazy`).
- **History:** edits coalesce within a short window per field (typing in one expression is one undo step); cursor/camera movement is not in history.

## Tests and checks

```bash
npm run typecheck   # strict TypeScript check
npm test            # Vitest unit tests (engine, plot data, 2D scene/SVG, schema, store)
npm run test:e2e    # Playwright tests against a production preview build
npm run test:all    # unit + e2e
```

Playwright's browser is not downloaded by `npm install`. Run once before E2E tests:

```bash
npx playwright install chromium
```

The E2E suite covers graph selection, dependency updates, undo/redo, parameters, symbolic vectors, field view switching, error isolation, IndexedDB persistence, all export formats, JSON import/validation, workspace duplication/deletion, 3D camera/preset/export behavior, 2D handle dragging with presets/custom/free steps and single-step undo, 3D axis-gizmo dragging, and parameter-driven matrix transformations.

## Scope and known limits

- Symbolic simplification is best-effort, not a proof-grade CAS. The app does not solve equations, integrate, or produce step-by-step derivations.
- Matrices are 2×2 to 4×4 (or rectangular with 2–4 rows and columns). Matrix powers, row reduction, eigenvalues/eigenvectors, least-squares solvers, and 3D rotation constructors are not included; use literals or `rotation(angle)` for 2D. Tensors, physical units/dimensional analysis, parametric curves, and 3D implicit surfaces are not included. Angles support radians and degrees only.
- Drag handles edit only plain tuple vector rows. Editing a derived vector directly is intentionally not supported; change its inputs (or define a numeric vector transformed by a matrix). Dragging rounds the tip position, not the delta, so an anchored vector whose tail sits off the snap grid keeps that fractional offset in its component values.
- Vector fields are sampled for visualization; sampling is capped (up to 24 samples across for 2D fields, 6 per axis in 3D volume mode) and singular points are skipped.
- Storage is local to one browser profile. Multi-tab concurrent editing and cloud sync/collaboration are not implemented.
- 3D requires WebGL. If a WebGL context cannot be created, the 3D view shows a clear fallback message while 2D continues to work.
- The app targets current evergreen browsers. It is desktop-first and responsive down to phone widths, but 2D pinch-zoom gestures are not custom-implemented (toolbar zoom buttons and the 3D touch controls cover that ground).
