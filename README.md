# TextCraft

**Animated 2D and real 3D text for EffectCraft, in one panel.**

## Summary

TextCraft is a ScriptUI panel for EffectCraft that turns plain text into styled, animated 2D and 3D titles. Pick a font, choose an intro, outro, combo or loop, and press Apply. Build solid 3D text with depth, bevels, materials, lights and a camera. Save and share your own presets.

## Description

TextCraft covers the whole text workflow inside EffectCraft:

- **Create & style:** generate text layers, choose from 83 fonts, set weight, size, tracking, leading, colors and stroke. Add a live background plate, batch find and replace, change case, and make number or timer counters.
- **Split text:** break text into separate Character, Word or Line layers, parented to a group, so every piece can be animated on its own.
- **2D animation:** 37 presets organised as **Intro**, **Outro**, **Combo** (a different intro and outro on the same text) and **Loop**, with separate intro and outro durations, stagger, easing (smooth, expo, back, bounce, elastic, spring) and direction.
- **3D studio:** 24 presets with the same four types, plus **Make 3D Text** with layered extrusion, Angular / Convex / Concave bevels, a drop shadow, 10 material finishes, a three-point lighting rig, a camera rig, text pose controls and nine one-click 3D looks. A **Motion Builder** lets you set start and end position, rotation, scale and opacity with optional spring physics.
- **Presets & utilities:** save your setup, import and export presets as JSON, center the anchor point, auto-fit text to the comp width, reverse an animation and clear everything TextCraft added.
- **First-run tutorial:** new users get a short guided tour, which can be replayed any time.

Animations are driven by layer expressions, so they follow each layer's in and out points and leave no stray keyframes. 3D text uses real 3D layers, so depth and perspective come from EffectCraft's own renderer.

## Install

1. In EffectCraft, choose **File > Scripts > Install ScriptUI Panel...** and select `TextCraft.jsx`.
2. Open **TextCraft** from the bottom of the **Window** menu.

You can also run it as a floating window with **File > Scripts > Run Script File...**.

To use JSON import and export, enable *Allow Scripts to Write Files and Access Network* in EffectCraft's scripting preferences.

## Quick start

1. Open or create a composition.
2. On the **CREATE** tab, type your words and press **Create Text Layer**.
3. Go to **2D ANIM**, pick **Intro**, choose a preset and press **Apply as INTRO**.
4. Want an exit? Choose **Outro**, or build both at once on the **Combo** page.
5. For solid 3D text, open **3D STUDIO**, pick a look and press **BUILD 3D TEXT**.

To change the words later, select the text, run **Clear TextCraft Effects** (PRESETS > Utilities), edit the text and apply a preset again.

## Keeping it fast

Real 3D depth uses extra layers. Set **Letter depth quality** (3D STUDIO > 3D Timing) to **Draft** while you animate, and use **Balanced** or **High** only on short titles. For long text, split by Word or Line.

## Showcase

`TextCraft_Showcase.jsx` builds a complete 12-second demo edit (neon title, animated tagline, rotating 3D text and a typewriter outro). Run it with **File > Scripts > Run Script File...**. It works on its own, without the panel.

## Files

| File | Purpose |
|---|---|
| `TextCraft.jsx` | The TextCraft panel |
| `TextCraft_Showcase.jsx` | One-click demo edit |
| `README.md` | This file |
| `LICENSE` | MIT license |

## Troubleshooting

- **Fonts look wrong:** the font must be installed on your system. Type `=ExactPostScriptName` in the font field to force a specific font.
- **3D extrusion does nothing:** native extrusion needs the Advanced 3D renderer. The default layered depth works in every renderer.
- **Panel feels slow:** lower the depth quality to Draft, or undo and split the text by Word or Line.
- **Import or export fails:** enable script file access in EffectCraft's preferences.

## License

Released under the MIT License. See `LICENSE`.
