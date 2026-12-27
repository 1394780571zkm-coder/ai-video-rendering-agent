"""Return a face box from a video still for automatic presenter framing."""
import json
import shutil
import sys
import tempfile
from pathlib import Path

import cv2


image = cv2.imread(sys.argv[1])
if image is None:
    raise SystemExit("cannot read presenter frame")
gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
with tempfile.TemporaryDirectory(prefix="presenter-face-") as temporary:
    # OpenCV's Windows loader cannot open a cascade under a Unicode project path.
    model = Path(temporary) / "face.xml"
    shutil.copyfile(Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml", model)
    cascade = cv2.CascadeClassifier(str(model))
    faces = cascade.detectMultiScale(gray, scaleFactor=1.08, minNeighbors=5,
                                     minSize=(max(28, image.shape[1] // 28), max(28, image.shape[0] // 28)))
if len(faces):
    x, y, width, height = max(faces, key=lambda row: row[2] * row[3])
    print(json.dumps({"face": {"x": int(x), "y": int(y), "width": int(width), "height": int(height)}}))
else:
    print(json.dumps({"face": None}))
