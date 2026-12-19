import { expect, test, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

async function rowByName(page: Page, name: string): Promise<Locator> {
  const rows = page.locator(".def-row");
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  for (let i = 0; i < count; i += 1) {
    const row = rows.nth(i);
    if ((await row.locator(".lhs-input").inputValue()) === name) return row;
  }
  throw new Error(`No calculation row named "${name}"`);
}

async function selectedRow(page: Page): Promise<Locator> {
  const row = page.locator(".def-row.selected");
  await expect(row).toHaveCount(1);
  return row;
}

async function addCalculation(page: Page, kind: "Vector" | "Parameter" | "Field"): Promise<Locator> {
  await page.locator(".add-btn", { hasText: kind }).click();
  return selectedRow(page);
}

async function resultText(row: Locator): Promise<string> {
  return (await row.locator(".result-body").innerText()).replace(/\s+/g, " ").trim();
}

function monitorPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function exportFile(
  page: Page,
  formatLabel: string,
  outputPath: string,
): Promise<string> {
  await page.locator(".export-btn").click();
  const dialog = page.locator(".export-dialog");
  await expect(dialog).toBeVisible();
  const card = dialog.locator(".format-card", { hasText: formatLabel });
  await expect(card).toBeEnabled();
  await card.click();
  const downloadPromise = page.waitForEvent("download");
  await dialog.locator(".export-foot .btn-primary").click();
  const download = await downloadPromise;
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await download.saveAs(outputPath);
  await expect(dialog).toHaveCount(0);
  return outputPath;
}

test("2D calculations stay linked to the graph, with undo/redo and parameters", async ({ page }) => {
  const errors = monitorPageErrors(page);
  await page.goto("/");
  await expect(page.locator(".calc-heading h2")).toHaveText("Calculations");
  await expect(page.locator(".def-row")).toHaveCount(6);

  // --- Clicking a vector on the graph selects its row ---------------------
  const canvas = page.locator(".plot2d-canvas");
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  // Mirror the fit camera: 4x4 world spans, 48px padding, 30px top inset.
  const scale = Math.min((box.width - 96) / 4, (box.height - 96 - 30) / 4);
  const camX = 2;
  const camY = 1.5 + 15 / scale;
  const toScreen = (x: number, y: number) => ({
    x: box.x + box.width / 2 + (x - camX) * scale,
    y: box.y + box.height / 2 - (y - camY) * scale,
  });
  const onC = toScreen(2, 1.5);
  await page.mouse.click(onC.x, onC.y);
  await expect(page.locator(".def-row.selected .lhs-input")).toHaveValue("c");
  const empty = toScreen(0.5, 3.5);
  await page.mouse.click(empty.x, empty.y);
  await expect(page.locator(".def-row.selected")).toHaveCount(0);

  // --- Editing a dependency updates results immediately --------------------
  const rowA = await rowByName(page, "a");
  await rowA.locator(".expr-input").fill("(4, 0)");
  const rowC = await rowByName(page, "c");
  await expect(rowC.locator(".result-body")).toContainText(/\(5,\s*2\)/);
  const rowTheta = await rowByName(page, "theta");
  await expect(rowTheta.locator(".result-body")).toContainText("63.43495");

  // --- Undo and redo via keyboard shortcuts ---------------------------------
  await page.keyboard.press("Control+z");
  await expect((await rowByName(page, "c")).locator(".result-body")).toContainText(/\(4,\s*3\)/);
  await page.keyboard.press("Control+Shift+z");
  await expect((await rowByName(page, "c")).locator(".result-body")).toContainText(/\(5,\s*2\)/);
  await page.keyboard.press("Control+z");
  await expect((await rowByName(page, "c")).locator(".result-body")).toContainText(/\(4,\s*3\)/);

  // --- Parameter + symbolic vector ------------------------------------------
  let paramRow = await addCalculation(page, "Parameter");
  await expect(paramRow.locator(".lhs-input")).toHaveValue("t");
  await expect(paramRow.locator(".param-value-input")).toHaveValue("1");
  await paramRow.locator(".param-value-input").fill("2.5");
  await expect(paramRow.locator(".param-slider")).toHaveValue("2.5");

  const vectorRow = await addCalculation(page, "Vector");
  await expect(vectorRow.locator(".lhs-input")).toHaveValue("f");
  await vectorRow.locator(".expr-input").fill("t * a");
  const dependentRow = await rowByName(page, "f");
  const symbolicText = await resultText(dependentRow);
  expect(symbolicText).toContain("3⋅t");
  expect(symbolicText).toContain("≈ (7.5, 2.5)");

  paramRow = await rowByName(page, "t");
  await paramRow.locator(".param-slider").focus();
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowLeft");
  await expect((await rowByName(page, "f")).locator(".result-body")).toContainText("(6, 2)");

  // --- Deleting rows ---------------------------------------------------------
  await (await rowByName(page, "f")).locator(".row-actions .icon-btn.danger").click();
  await expect(page.locator(".def-row")).toHaveCount(7);
  await (await rowByName(page, "t")).locator(".icon-btn.danger").click();
  await expect(page.locator(".def-row")).toHaveCount(6);

  expect(errors).toEqual([]);
});

test("vector fields switch cleanly between 2D and 3D and isolate errors", async ({ page }) => {
  const errors = monitorPageErrors(page);
  await page.goto("/");
  await page.locator('button[aria-label="New workspace"]').click();
  await expect(page.locator(".calc-title-row .count-pill")).toHaveText("1");
  await expect(page.locator(".workspace-title")).toHaveValue("Untitled workspace");

  // New 2D field is valid and exposes field plot controls.
  let fieldRow = await addCalculation(page, "Field");
  await expect(fieldRow.locator(".lhs-input")).toHaveValue("F(x, y)");
  await expect(fieldRow.locator(".row-error")).toHaveCount(0);
  await expect(page.locator(".field-settings")).toBeVisible();

  // Turn it into a 3D field.
  await fieldRow.locator(".lhs-input").fill("F(x, y, z)");
  await fieldRow.locator(".lhs-input").blur();
  fieldRow = await rowByName(page, "F(x, y, z)");
  await fieldRow.locator(".expr-input").fill("(-y, x, 0)");
  await expect(fieldRow.locator(".row-error")).toHaveCount(0);
  await expect(fieldRow.locator(".kind-badge")).toHaveText(/3d field/i);

  // 3D view renders and offers placement choices.
  await page.locator(".view-option", { hasText: "3D" }).click();
  const plot3d = page.locator(".plot3d-canvas");
  await expect(plot3d).toBeVisible();
  await expect(page.locator(".plot3d-fallback")).toHaveCount(0);
  const placement = page.locator(".select-field select");
  await expect(placement).toBeVisible();
  await placement.selectOption("volume");
  await expect(placement).toHaveValue("volume");

  // In 2D, the embedded vector stays visible while the 3D field is hidden with a notice.
  await page.locator(".view-option", { hasText: "2D" }).click();
  await expect(page.locator(".hidden-notice")).toContainText("1 3D item is hidden in 2D view");

  // Hiding the vector too leaves a helpful empty state that can jump back to 3D.
  const rowA = await rowByName(page, "a");
  const eyeButton = rowA.locator(".row-actions button[aria-pressed]");
  await eyeButton.click();
  await expect(eyeButton).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".hidden-notice")).toHaveCount(0);
  await expect(page.locator(".stage-empty-card")).toContainText("3D items are hidden in this view");
  await page.locator(".stage-empty-card .btn").click();
  await expect(page.locator(".view-option.active")).toContainText("3D");
  await expect(plot3d).toBeVisible();

  // Show the vector again, then make it 3D.
  await (await rowByName(page, "a")).locator(".row-actions button[aria-pressed]").click();
  await rowA.locator(".expr-input").fill("(2, 1, 1)");
  const vectorRow = await addCalculation(page, "Vector");
  await expect(vectorRow.locator(".lhs-input")).toHaveValue("b");
  await vectorRow.locator(".expr-input").fill("a + (1, 2)");
  const rowB = await rowByName(page, "b");
  await expect(rowB.locator(".row-error")).toContainText(/same dimension/i);
  await expect((await rowByName(page, "a")).locator(".row-error")).toHaveCount(0);
  await expect((await rowByName(page, "a")).locator(".kind-badge")).toHaveText(/3d vector/i);

  expect(errors).toEqual([]);
});

test("persists a workspace, exports every 2D format, and imports files back", async ({ page }, testInfo) => {
  const errors = monitorPageErrors(page);
  await page.goto("/");
  await expect(page.locator(".def-row")).toHaveCount(6);

  // --- Edit + rename + autosave + reload ------------------------------------
  await (await rowByName(page, "a")).locator(".expr-input").fill("(4, 0)");
  await page.locator(".workspace-title").fill("Saved session");
  await expect(page.locator(".save-state")).toContainText("Saved");
  await page.waitForTimeout(700);
  await page.reload();

  await expect(page.locator(".workspace-title")).toHaveValue("Saved session");
  await expect(page.locator(".def-row")).toHaveCount(6);
  await expect((await rowByName(page, "c")).locator(".result-body")).toContainText(/\(5,\s*2\)/);

  // --- JSON export -----------------------------------------------------------
  const jsonPath = testInfo.outputPath("saved-session.resultant.json");
  await exportFile(page, "Workspace JSON", jsonPath);
  const json = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as {
    schemaVersion: number;
    name: string;
    definitions: Array<{ expression: string }>;
  };
  expect(json.schemaVersion).toBe(1);
  expect(json.name).toBe("Saved session");
  expect(json.definitions).toHaveLength(6);
  expect(json.definitions[0].expression).toBe("(4, 0)");

  // --- CSV export ------------------------------------------------------------
  const csvPath = testInfo.outputPath("saved-session-results.csv");
  await exportFile(page, "CSV results", csvPath);
  const csv = fs.readFileSync(csvPath, "utf8");
  expect(csv.startsWith("name,type,input,symbolic,numeric,magnitude,error")).toBe(true);
  expect(csv).toContain('c,2D vector,c = a + b,"(5, 2)","(5, 2)",5.385165,');
  expect(csv).toContain("theta,scalar");

  // --- SVG export ------------------------------------------------------------
  const svgPath = testInfo.outputPath("saved-session.svg");
  await exportFile(page, "SVG image", svgPath);
  const svg = fs.readFileSync(svgPath, "utf8");
  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg).toContain('width="1600"');
  expect(svg).toContain('height="1000"');
  expect(svg).toContain('viewBox="0 0 800 500"');
  expect(svg).toContain(">a</text>");
  expect(svg).toContain(">c</text>");
  expect(svg).not.toContain("<script");

  // --- PNG export ------------------------------------------------------------
  const pngPath = testInfo.outputPath("saved-session.png");
  await exportFile(page, "PNG image", pngPath);
  const png = fs.readFileSync(pngPath);
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(png.readUInt32BE(16)).toBe(1600);
  expect(png.readUInt32BE(20)).toBe(1000);
  expect(png.length).toBeGreaterThan(20_000);

  // --- Import the exported JSON ----------------------------------------------
  const beforeImport = await page.locator(".ws-item").count();
  await page.locator('input[type="file"]').setInputFiles(jsonPath);
  await expect(page.locator(".ws-item")).toHaveCount(beforeImport + 1);
  await expect(page.locator(".workspace-title")).toHaveValue("Saved session 2");
  await expect(page.locator(".def-row")).toHaveCount(6);
  await expect(page.locator(".toast")).toContainText("Imported");

  // Invalid files get a helpful error instead of breaking the library.
  await page.locator('input[type="file"]').setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"hello":"world"}'),
  });
  await expect(page.locator(".toast")).toContainText("isn't a valid Resultant workspace");

  // --- Duplicate and delete ---------------------------------------------------
  const beforeDuplicate = await page.locator(".ws-item").count();
  await page.locator('.ws-item.active button[aria-label="Duplicate workspace"]').click();
  await expect(page.locator(".ws-item")).toHaveCount(beforeDuplicate + 1);
  await expect(page.locator(".workspace-title")).toHaveValue(/ copy$/);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator('.ws-item.active button[aria-label="Delete workspace"]').click();
  await expect(page.locator(".ws-item")).toHaveCount(beforeDuplicate);

  expect(errors).toEqual([]);
});

test("3D view renders, changes camera, and exports a PNG", async ({ page }, testInfo) => {
  const errors = monitorPageErrors(page);
  await page.goto("/");
  await page.locator(".ws-item-main", { hasText: "3D mechanics" }).click();
  const canvas = page.locator(".plot3d-canvas");
  await expect(canvas).toBeVisible();
  await expect(page.locator(".plot3d-fallback")).toHaveCount(0);
  await page.waitForTimeout(700);

  // Camera presets visibly change the scene.
  const isoShot = await canvas.screenshot();
  await page.locator(".camera-presets .tool-btn", { hasText: "Top" }).click();
  await page.waitForTimeout(500);
  const topShot = await canvas.screenshot();
  expect(Buffer.compare(isoShot, topShot)).not.toBe(0);

  // Dragging orbits the camera.
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.55);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6 + 90, box.y + box.height * 0.55 + 35, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  }
  const orbitShot = await canvas.screenshot();
  expect(Buffer.compare(topShot, orbitShot)).not.toBe(0);

  // Fit and iso presets are operable after orbiting.
  await page.locator(".stage-tools .tool-btn.wide").click();
  await page.locator(".camera-presets .tool-btn", { hasText: "Iso" }).click();
  await page.waitForTimeout(400);

  // SVG is unavailable in 3D; PNG export uses software WebGL in CI.
  await page.locator(".export-btn").click();
  const dialog = page.locator(".export-dialog");
  await expect(dialog.locator(".format-card", { hasText: "SVG image" })).toBeDisabled();
  await dialog.locator(".format-card", { hasText: "PNG image" }).click();
  const downloadPromise = page.waitForEvent("download");
  await dialog.locator(".export-foot .btn-primary").click();
  const download = await downloadPromise;
  const pngPath = testInfo.outputPath("mechanics-3d.png");
  await download.saveAs(pngPath);
  await expect(dialog).toHaveCount(0);

  const png = fs.readFileSync(pngPath);
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(png.readUInt32BE(16)).toBe(1600);
  expect(png.readUInt32BE(20)).toBe(1000);
  expect(png.length).toBeGreaterThan(20_000);

  // The interactive scene comes back after exporting.
  await expect(canvas).toBeVisible();
  expect(errors).toEqual([]);
});

test("2D drag handles move numeric vectors with step snapping and one-step undo", async ({ page }) => {
  const errors = monitorPageErrors(page);
  await page.goto("/");
  await expect(page.locator(".def-row")).toHaveCount(6);

  const canvas = page.locator(".plot2d-canvas");
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  const scale = Math.min((box.width - 96) / 4, (box.height - 96 - 30) / 4);
  const camX = 2;
  const camY = 1.5 + 15 / scale;
  const toScreen = (x: number, y: number) => ({
    x: box.x + box.width / 2 + (x - camX) * scale,
    y: box.y + box.height / 2 - (y - camY) * scale,
  });
  const dragWorld = async (from: [number, number], to: [number, number], hold?: () => Promise<void>) => {
    const a = toScreen(...from);
    const b = toScreen(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
    await page.mouse.move(b.x, b.y, { steps: 6 });
    if (hold) await hold();
    await page.mouse.up();
  };

  // Default step is 0.5: (4.7, 2.7) snaps to (4.5, 2.5).
  await dragWorld([3, 1], [4.7, 2.7], async () => {
    await expect(canvas).toBeVisible();
    // While dragging, the sheet already shows the snapped value.
    await expect((await rowByName(page, "a")).locator(".expr-input")).toHaveValue("(4.5, 2.5)");
  });
  await expect((await rowByName(page, "a")).locator(".expr-input")).toHaveValue("(4.5, 2.5)");
  await expect((await rowByName(page, "c")).locator(".result-body")).toContainText(/\(5\.5,\s*4\.5\)/);

  // The whole drag is a single undo step.
  await page.locator('button[aria-label="Undo"]').click();
  await expect((await rowByName(page, "a")).locator(".expr-input")).toHaveValue("(3, 1)");

  // A custom step changes the snap grid: 0.25 snaps (4.7, 2.7) to (4.75, 2.75).
  const stepInput = page.locator('input[aria-label="Gizmo snap step"]');
  await stepInput.scrollIntoViewIfNeeded();
  await stepInput.fill("0.25");
  await stepInput.press("Enter");
  await expect(stepInput).toHaveValue("0.25");
  await dragWorld([3, 1], [4.7, 2.7]);
  await expect((await rowByName(page, "a")).locator(".expr-input")).toHaveValue("(4.75, 2.75)");

  // Undo, turn snapping off, and drag freely inside the fitted view.
  await page.locator('button[aria-label="Undo"]').click();
  await expect((await rowByName(page, "a")).locator(".expr-input")).toHaveValue("(3, 1)");
  await page.getByRole("switch", { name: /Snap to step/ }).click();
  await dragWorld([3, 1], [4.1, 1.3]);
  await expect((await rowByName(page, "a")).locator(".expr-input")).toHaveValue("(4.1, 1.3)");

  // Handles can be hidden from the stage toolbar.
  const gizmoButton = page.locator('.stage-tools button[aria-label="Toggle drag handles"]');
  await expect(gizmoButton).toHaveAttribute("aria-pressed", "true");
  await gizmoButton.click();
  await expect(gizmoButton).toHaveAttribute("aria-pressed", "false");

  expect(errors).toEqual([]);
});

test("transformation matrices apply to vectors, fields, and parameter sliders", async ({ page }) => {
  const errors = monitorPageErrors(page);
  await page.goto("/");
  await page.locator(".ws-item-main", { hasText: "Transform lab" }).click();
  await expect(page.locator(".workspace-title")).toHaveValue("Transform lab");
  await expect(page.locator(".def-row")).toHaveCount(4);

  const matrixRow = await rowByName(page, "M");
  await expect(matrixRow.locator(".kind-badge")).toHaveText(/2×2 matrix/i);
  await expect(matrixRow.locator(".result-approx")).toContainText("[[0.8660254, -0.5], [0.5, 0.8660254]]");
  const wRow = await rowByName(page, "w");
  await expect(wRow.locator(".result-approx")).toContainText("≈ (1.232051, 1.866025)");

  // Rotate to 90°; the derived vector follows and matrices display clean zeros.
  const thetaRow = await rowByName(page, "theta");
  await thetaRow.locator(".param-value-input").fill("90");
  await expect((await rowByName(page, "w")).locator(".result-approx")).toContainText("≈ (-1, 2)");
  await expect((await rowByName(page, "M")).locator(".result-approx")).toContainText("[[0, -1], [1, 0]]");

  // Add a matrix row, see inline validation, then fix it.
  await page.locator(".add-btn", { hasText: "Matrix" }).click();
  const newMatrix = await selectedRow(page);
  await expect(newMatrix.locator(".lhs-input")).toHaveValue("N");
  await expect(newMatrix.locator(".kind-badge")).toHaveText(/2×2 matrix/i);
  await newMatrix.locator(".expr-input").fill("[[1, 2], [3]]");
  await expect((await rowByName(page, "N")).locator(".row-error")).toContainText(/2 to 4 numbers/i);
  await (await rowByName(page, "N")).locator(".expr-input").fill("[[0, -1], [1, 0]]");
  await expect((await rowByName(page, "N")).locator(".row-error")).toHaveCount(0);

  // Use the matrix in a new derived vector, then drag the editable input vector.
  await page.locator(".add-btn", { hasText: "Vector" }).click();
  const newVector = await selectedRow(page);
  await expect(newVector.locator(".lhs-input")).toHaveValue("a");
  await newVector.locator(".expr-input").fill("N * v");
  await expect((await rowByName(page, "a")).locator(".result-body")).toContainText(/[−-]1,\s*2/);

  // Fit the view, then drag v's handle: w = M * v updates through the matrix.
  await page.locator(".stage-tools .tool-btn.wide").click();
  const canvas = page.locator(".plot2d-canvas");
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  // Current points: origin, v = (2, 1), w = a = (-1, 2) -> 4×4 span centred at (0.5, 1).
  const scale = Math.min((box.width - 96) / 4, (box.height - 96 - 30) / 4);
  const camX = 0.5;
  const camY = 1 + 15 / scale;
  const toScreen = (x: number, y: number) => ({
    x: box.x + box.width / 2 + (x - camX) * scale,
    y: box.y + box.height / 2 - (y - camY) * scale,
  });
  const from = toScreen(2, 1);
  const to = toScreen(2.7, 1.7);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect((await rowByName(page, "v")).locator(".expr-input")).toHaveValue("(2.5, 1.5)");
  await expect((await rowByName(page, "w")).locator(".result-approx")).toContainText("≈ (-1.5, 2.5)");
  await expect((await rowByName(page, "a")).locator(".result-approx")).toContainText("≈ (-1.5, 2.5)");

  expect(errors).toEqual([]);
});

test("3D axis gizmo moves a selected vector along one snapped axis", async ({ page }) => {
  const errors = monitorPageErrors(page);
  await page.goto("/");
  await page.locator(".ws-item-main", { hasText: "3D mechanics" }).click();
  const canvas = page.locator(".plot3d-canvas");
  await expect(canvas).toBeVisible();
  await expect(page.locator(".plot3d-fallback")).toHaveCount(0);
  await page.waitForTimeout(900);

  // Selecting the numeric row shows the axis gizmo at its tip.
  const rowA = await rowByName(page, "a");
  await rowA.locator(".row-result-line").click();
  await page.waitForTimeout(500);
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  // Find the X-axis hit area by scanning for its hover hint in the fixed,
  // fitted default view. A 6px grid inside this region always crosses the shaft.
  const tooltip = page.locator(".gizmo-tooltip");
  let hit: { x: number; y: number } | null = null;
  outer: for (let y = 450; y <= 560; y += 6) {
    for (let x = 450; x <= 580; x += 6) {
      await page.mouse.move(box.x + x, box.y + y);
      const info = await tooltip.evaluate((el) => ({ opacity: el.style.opacity, text: el.textContent ?? "" }));
      if (info.opacity === "1" && info.text.startsWith("Drag X")) {
        hit = { x, y };
        break outer;
      }
    }
  }
  expect(hit).not.toBeNull();
  if (!hit) return;

  // The X arrow points down-right in the isometric view; dragging that way
  // increases x and snaps the tip coordinate to the 0.5 step.
  await page.mouse.move(box.x + hit.x, box.y + hit.y);
  await page.mouse.down();
  await page.mouse.move(box.x + hit.x + 40, box.y + hit.y + 16, { steps: 8 });
  await page.mouse.up();

  const after = await (await rowByName(page, "a")).locator(".expr-input").inputValue();
  const values = after.replace(/[()]/g, "").split(",").map((part) => Number(part.trim()));
  expect(values).toHaveLength(3);
  expect(values[0]).toBeGreaterThan(2);
  expect(Number.isInteger(values[0] / 0.5)).toBe(true);
  expect(values[1]).toBe(1);
  expect(values[2]).toBe(1);

  // One undo restores the pre-drag vector.
  await page.locator('button[aria-label="Undo"]').click();
  await expect((await rowByName(page, "a")).locator(".expr-input")).toHaveValue("(2, 1, 1)");
  expect(errors).toEqual([]);
});
