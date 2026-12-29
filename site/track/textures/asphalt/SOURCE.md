# Road asphalt
"Asphalt Pit Lane" by Dimitrios Savva, Poly Haven — https://polyhaven.com/a/asphalt_pit_lane
License: CC0 (public domain). 1k JPG maps; the scan covers 2 × 2 m.
- road_diff.jpg — albedo (sRGB)
- road_nor.jpg  — normal, OpenGL convention (+Y up; what three.js expects)
- road_arm.jpg  — R ambient occlusion, G roughness, B metalness
- All three maps are flattened: large-scale (≥ ~0.1 m) drift removed — brightness in diff, tilt in nor, AO/roughness in arm — so the 2 m repeat doesn't read as a checkerboard; the shader adds large patches instead.
