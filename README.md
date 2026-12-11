# DeLorean DMC-12 — browser 3D viewer

A single-page Three.js scene: PBR stainless body, studio HDRI lighting, ACES
tone mapping, GTAO ambient occlusion, a little bloom, a reflective studio floor
and an orbit camera with inertia for mouse and touch.

## Files

    index.html   markup and the import map for three.js
    style.css    full-screen canvas, no interface elements
    script.js    scene, materials, model, camera, post-processing
    hdr/         studio HDRIs (Poly Haven, CC0)
    model/       delorean.glb, the DMC-12 model

## Run

Serve the folder over HTTP (the HDRI and the model are fetched at runtime):

    python3 -m http.server 8000

then open http://localhost:8000/index.html. three.js itself comes from unpkg,
so the page needs an internet connection.

## The car

The scene loads `model/delorean.glb`, a real DMC-12 model: 169,930 triangles,
41 meshes, 17 PBR materials, no textures. It is scaled to the real DMC-12 length
(4.267 m), centred, dropped onto the floor, given shadow flags and lit by the
same studio environment. On start it replaces the procedural car.

The procedural car is still in `script.js` as a fallback: remove or rename
`model/delorean.glb` and it appears again, unchanged.

## Credits

- Car model: **"DeLorean  DMC-12" by JandroS** — licensed under
  **CC BY 4.0**. Source: <https://sketchfab.com/3d-models/delorean-dmc-12-7001f739fe594314b5a3081163577139>.
  Licence: <https://creativecommons.org/licenses/by/4.0/>.
  Changes: scaled to 4.267 m, re-oriented, and the body material's roughness
  raised from 0.12 to 0.24 so the studio HDRI reads as brushed steel rather
  than a mirror. No geometry was edited.
- Studio HDRI "Brown Photostudio 02" by Greg Zaal, Poly Haven — CC0.
- Procedural fallback car: built in `script.js` (lofted body shell, lathed
  tyres, turbine rims, panel shut lines, louvres and lamps).
