# PCB → Breadboard

Load a KiCad netlist (`.net`) and get an interactive, step-by-step breadboard build guide.

```
npm start      # serves http://localhost:8080 (needs python3), then open it
npm test       # parser + layout + electrical-connectivity tests (Node 20+)
```
Open `http://localhost:8080/?demo` for the built-in 555 blinker.

**Export a netlist:** KiCad Schematic Editor → File → Export → Netlist… (KiCad format).

## How it works
- `src/netlist.js` – S-expression parser → components, pins, nets
- `src/layout.js` – places ICs across the centre gap, passives on strips of their nets, joins strips with jumpers, wires power/ground to rails, writes the steps. `verifyPlan` independently checks every net is connected and none are shorted.
- `src/render.js` – SVG board (resistor colour bands, LED/diode/electrolytic polarity marks)
- `src/pricing.js` – grouped parts list + budget (estimated USD prices, editable; spare %, budget limit, CSV export)
- `src/panel.js` – printable A4 “modular synth” faceplate for the breadboard, at true size (print at 100%)
- `src/app.js` – UI (steps, zoom, net highlight, drag & drop)

## Limits (v1)
Adds extra 830-point breadboards (up to 6) when a circuit doesn't fit; through-hole DIP ICs only (SMD ICs get a warning); two supply rails (a 3rd supply is wired with jumpers); greedy placer, so big circuits have many wires.
