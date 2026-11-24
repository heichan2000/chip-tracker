# Chip Tracker: product spec

2026-11-22 · Jin · Live version: https://claude.ai/artifact/XJsVouUGvJTioQYc2wXRt2

## Purpose and scope

Chip Tracker is a personal, local-first tracker builder. It logs every chip I operate on, and I decide inside the app what gets tracked for each chip type. The goal is to find defect patterns and improve recipes over time.

**The gap it fills**

- The lab MES only records pass/fail and move-outs to shipping. It holds no grinding, lapping or polishing data and no recipes.
- The team tracks Iceman in an Excel sheet, one sheet per chip type, because chips differ in fixtures, recipes, operations and properties.
- LDPN2, the new chip, has no tracker at all.

**Scope**

- One universal app for every chip type, present and future.
- Personal use for now. Data stays on my devices, not in the cloud.
- Devices: an Android tablet or phone at the machine, and a Windows laptop. Optional backup/sync between them.
- Every chip I operate on is logged, pass or fail.
- Built in: only chip ID, chip name and chip type. Every other field, layer, material and operation is defined by me in the app, and can be changed at any time as I learn what is worth tracking.

## Core concepts

The app separates what a chip type *is* (its setup) from what *happened* to each chip (its records). I build each chip type's setup in the app, and the app generates the logging screens from it.

**Built into every chip:** chip ID, chip name, chip type, result (pass/fail), and timestamps recorded automatically. Nothing else is assumed.

**What I define per chip type, in the app**

- **Fields** at any level: per chip, per layer, per operation, or per pass.
- **Layers:** any number, each with a material from my own materials list.
- **Operations:** any number, in any order, each with its own fields. Any operation can be set to repeat in passes.
- **Choice lists:** the options for any choice field (e.g. defect types, fixtures).

**Field types** are the menu I pick from when adding a field. They are building blocks, not assumed data.

| Type | Use |
| --- | --- |
| Number (with unit, optional min/max spec) | Any setting or measurement |
| Choice (list I define) | Anything I want to count or group by |
| Text | Notes |
| Pass / fail | Checks |
| Photo | Images |
| Tool reference | Points to a tool in the registry; its usage counter goes up automatically |
| Calculated (formula) | Computed from other fields I choose |

**Optional field role: input or outcome.** I can tag a field as something I set or choose (input) or something I measure or observe (outcome). The analysis then shows which inputs move which outcomes, without knowing what the fields mean.

**Saved field groups.** Any set of fields I build can be saved and reused in other chip types, then adjusted there.

## Chip type editor

The editor is part of version 1. Every chip type is set up and changed here, with no code or config files.

- Create a chip type and give it a name.
- Add, rename, reorder or hide fields at the chip, layer, operation or pass level.
- Add as many layers as the chip has, and set each layer's material.
- Add materials to my materials list whenever a new one shows up.
- Create operations, set their order, choose their fields, and turn on "repeats in passes".
- Build choice lists and edit their options later.
- Add calculated fields from any number fields I choose.
- Copy an existing chip type as a starting point, then change anything.

**Example:** a new chip arrives with a fourth layer in a material I haven't used. I add the material to the list, add a fourth layer to that chip type, and add any layer fields I want. Logging can start right away.

**Changing a setup never breaks old data**

- A field added later shows as blank on chips logged before it existed.
- A hidden field keeps all its data and can be shown again.
- Renaming a field keeps its history.
- Each chip records which version of its chip type's setup it was logged with.

## Example of a setup I could build: polish-square grind

This is an example of what the editor makes possible, not a built-in feature. The grinding side is ground down to a polish square; the distance in microns from the square to the edge shows how much is left. Grinding moves from 9 µm film to 3 µm, then 0.5 µm at the square. Glass and silicon are ground together on a side face (about 50/50 on Iceman). Brittle (thin, small-face) chips switch to 3 µm earlier; thick chips switch later.

In the editor this could be one operation set to repeat in passes, with fields such as film grit (choice), film used (tool reference) and distance to square before and after each pass (number, µm). A calculated field could then give material removed per pass. What I actually track is decided on the floor.

## Tools and consumables registry

I create the tool types and the individual tools myself; none are assumed. Each tool gets its own ID and a usage counter, shared across all chip types.

- **Tool types:** whatever I use, created in the app (e.g. a film, a fixture, a machine), each with fields I choose.
- **Usage counter:** goes up automatically each time a tool reference field logs that tool. I choose what it counts (uses, passes, minutes).
- **Lifecycle:** put into service, retired, with notes.
- **Labels:** optional QR or barcode per tool, so logging can be a scan.

Tools, date and shift are what all chip types share, so this registry is where cross-chip comparisons come from.

## Defects

Defects are fields like any other: I add them per chip type, at whichever level I find them.

- **Tip:** make defect type, location and severity choice fields rather than free text, so they can be counted and compared.
- **I add options as I see them:** a new defect type or location is added to its choice list on the spot; older chips simply don't have it.
- **Photo and notes** fields can sit next to any defect field.

Every chip is logged, pass or fail, so chips without defects form the baseline for comparison.

## Recipes and R&D

A recipe is a saved preset of values for the input fields I defined for an operation. Picking it pre-fills those fields; I only change what differs.

- **Versioned:** editing a recipe creates a new version. Each chip records the exact version used, so past runs are never rewritten.
- **Change note per version:** what changed, why, and what happened.
- **Planned vs. actual:** when I change a pre-filled value while logging, the app keeps both the recipe value and the actual value, with an optional reason.

## Analysis and dashboards

The analysis works on whatever fields I define: I pick fields, and the app charts them. Nothing depends on specific field names.

1. **Counts by choice:** a Pareto of any choice field, per chip type.
2. **Field vs. field:** any number field plotted against any other, colored by any choice field.
3. **Grouped results:** any outcome grouped by recipe version, tool, or any choice field.
4. **Over a tool's life:** any field plotted against a tool's usage counter.
5. **Recipe version comparison** on the same chip type.
6. **Pass/fail rate** by any input.
7. **Saved views:** a chart setup can be saved and reopened.

Every rate shows its sample size (n) next to it.

**Later (AI layer):** similar-chip lookup on fields I choose, plain-language questions over my data, defect photo classification. All opt-in; local-only by default.

## Logging at the machine

Entry has to take seconds, with gloves on.

- **Recipe + deviations:** picking a recipe pre-fills its fields; only changes are typed.
- **Same as last chip / last pass:** one tap.
- **Scan, don't type:** optional QR or barcode on tools.
- **Field order is mine:** the fields I use most go first.
- **Photo now, details later:** snap a photo at the machine, fill in the rest at the end of the shift.
- **Works offline.**

## Excel

- **Export:** one sheet per chip type in the team's column style, plus a raw values sheet and a field-definitions sheet, so an export doubles as a backup.
- **Import:** optional import of the team's Iceman history (pending permission).

## Open questions

- [ ] Are photos allowed at work? If not, use hand sketches for reference.
- [ ] Does every chip type follow an ordered sequence of operations, or should operations be optional in a setup?
- [ ] Is it OK to import the team's Iceman Excel history?
- [ ] Which Android tablet/phone exactly (affects the spike)?
