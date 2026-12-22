# Bedroom AC (Daikin FTKF24YV2S via SPOT Mini): control options

Known: IR blaster SL_P_IR_V2 (SPOT Mini); the AC is a virtual remote in the LifeSmart app; no profile/code/`ai` visible; local login works; Open Platform is Review Failed.

## Path B (first): run a LifeSmart scene by name
- Local protocol: `RunA` with `cron_name` = scene name (library `set_scene_async`). Confirmed in the library source.
- **No local scene list** (library: "Local protocol does not support scene list queries"): the agent must know the exact name; there is no stable local ID, the name is the key.
- No Open Platform needed to run. **Unverified:** whether a scene made in the cloud app is stored and run on the Smart Station (works offline) or only in the cloud. Only the physical probe answers this.
- Temperature: one command cannot carry it here, so scenes per value (e.g. 22/24/26) or the IR path below.
- A virtual remote that only has a power *toggle* is not an "off" command: do not build Off on it.
- Scene creation from the agent (`add_scene`) would change hub settings: not done.

## Path A: Open Platform
Needs resubmission (reason of "Review Failed" is not known to me). Gives `ai`, so `RunA` with {category, brand, keys, ai} and the AC `ir_control` {power, mode, temp, wind, swing} command becomes possible: a real temperature value.

## Path C: raw IR
Daikin ARC-type frames are known in open IR libraries, but the hub frame format for `sendcode` is poorly documented and not proven for FTKF24YV2S. Not tried: no brute force, a single technically justified frame only after A and B fail, with the owner present.

## Physical test (owner only)
`scripts/lifesmart-scene-probe.py` (agent stopped first; type YES; hidden hub password): sends ONE scene start by name. Only scenes named `SH AC …` / `SH_AC_…` are accepted.
