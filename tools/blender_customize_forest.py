"""
Blender 3.x / 4.x Companion Script — Open & Customize the 3D Forest or Doraemon GLB Assets!
Usage inside Blender:
  1. Open Blender -> Scripting Workspace -> Open this file -> Run Script
  2. Or via CLI: blender --python tools/blender_customize_forest.py
It imports public/models/forest_scene.glb and public/models/doraemon.glb into your Blender viewport
so you can sculpt, paint, add extra free BlenderKit / Sketchfab / PolyHaven meshes, and re-export!
"""

import os
from pathlib import Path

try:
    import bpy  # type: ignore

    project_dir = Path(__file__).resolve().parent.parent
    models_dir = project_dir / "public" / "models"

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)

    forest_glb = models_dir / "forest_scene.glb"
    doraemon_glb = models_dir / "doraemon.glb"

    if forest_glb.exists():
        bpy.ops.import_scene.gltf(filepath=str(forest_glb))
        print(f"Imported {forest_glb}")

    if doraemon_glb.exists():
        bpy.ops.import_scene.gltf(filepath=str(doraemon_glb))
        print(f"Imported {doraemon_glb}")

    # Set up sunlit forest preview lighting in Blender
    light_data = bpy.data.lights.new(name="ForestSun", type="SUN")
    light_data.energy = 3.5
    light_obj = bpy.data.objects.new(name="ForestSun", object_data=light_data)
    bpy.context.collection.objects.link(light_obj)
    light_obj.location = (15.0, -20.0, 30.0)
    light_obj.rotation_euler = (0.65, 0.2, 0.5)

except ImportError:
    print("Run this script inside Blender (https://www.blender.org) to edit the .glb scenes visually!")
