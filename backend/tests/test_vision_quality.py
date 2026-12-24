"""Offline regression checks. Run as a module with JPEG paths to compare both versions."""
import base64
import hashlib
import io
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from backend import vision
from backend.main import make_jpeg


LABELS = np.array([("食材甲", "顆"), ("食材乙", "片"), ("", "-")])


def names(whole, crops):
    rows = vision._choose(LABELS, np.array(whole), np.array(crops))
    assert all(r["quantity"] == 1 and r["unit"] in {"顆", "片"} for r in rows)
    return [r["name"] for r in rows]


def test_class_vectors_preserved():
    with np.load(vision.LABELS, allow_pickle=False) as bank:
        assert bank["names"].shape == (73, 2)
        assert bank["features"].shape == (73, 512)
        assert np.allclose(np.linalg.norm(bank["features"], axis=1), 1)
        assert len(set(bank["names"][:, 0]) - {""}) == 38
        assert not any(bank["names"][38:, 0])


def test_whole_view_restores_edges_lost_by_crop():
    image = Image.new("RGB", (400, 200), "white")
    image.paste("black", (0, 0, 70, 200))
    center, padded = vision._global_views(image)
    assert vision._tensor(center)[:, 112, 10].min() > 1
    assert vision._tensor(padded)[:, 112, 10].max() < -1
    assert len(list(vision._global_views(Image.new("RGB", (64, 64))))) == 1


@pytest.mark.parametrize("colour", ["red", "yellow", "white", "black", (123, 117, 104)])
def test_plain_image_rejected_before_model_load(monkeypatch, colour):
    monkeypatch.setattr(vision, "available", lambda: True)
    monkeypatch.setattr(vision, "_model", lambda: pytest.fail("unexpected inference"))
    data = io.BytesIO()
    Image.new("RGB", (256, 144), colour).save(data, format="JPEG")
    assert vision.predict(data.getvalue()) == []


def test_close_background_requires_local_agreement():
    whole = [[.30, .2, .29]]
    assert names(whole, []) == []
    assert names(whole, [[.29, .24, .28]]) == ["食材甲"]
    assert names([[.3, .21, .299]], [[.29, .24, .28]]) == []


def test_isolated_crop_needs_other_evidence():
    whole = [[.31, .21, .23]]
    patch = [.21, .32, .23]
    assert names(whole, [patch]) == ["食材甲"]
    assert names(whole, [patch, patch]) == ["食材甲", "食材乙"]
    assert names([[.20, .21, .32]], [patch]) == []


def test_strong_crop_with_global_support_and_no_duplicates():
    patch = [.21, .31, .23]
    assert names([[.31, .27, .18]], [patch]) == ["食材甲", "食材乙"]
    assert names([patch], [patch, patch]) == ["食材乙"]


def test_no_ambiguous_or_blank_label():
    assert names([[.298, .30, .23]], []) == []
    assert names([[.2, .08, .10]], []) == []
    assert names([[.2, .17, .30]], [[.2, .18, .29]] * 4) == []


def _baseline_predictions(data):
    """Historical five-crop baseline using the unchanged first 47 vectors."""
    model, labels, bank = vision._model()
    image = Image.open(io.BytesIO(data)).convert("RGB")
    w, h = image.size
    views = [image] + [
        image.crop((int(x*w), int(y*h), int((x+.62)*w), int((y+.62)*h)))
        for x in [0, .38] for y in [0, .38]
    ]
    guesses = {}
    for i, view in enumerate(views):
        embedding = model.run(None, {"pixel_values": vision._tensor(view)[None]})[0][0]
        scores = bank[:47] @ (embedding / max(np.linalg.norm(embedding), 1e-8))
        a, b = scores.argsort()[-2:]
        name = str(labels[b, 0])
        if name and scores[b] >= .208 and scores[b]-scores[a] >= (.004 if i == 0 else .013):
            guesses[name] = None
    return list(guesses)[:4]


if __name__ == "__main__":
    import sys
    for file in sys.argv[1:]:
        raw = Path(file).read_bytes()
        photo = make_jpeg(base64.b64encode(raw).decode("ascii"))
        print(Path(file).name, hashlib.sha256(raw).hexdigest()[:12],
              _baseline_predictions(photo), [r["name"] for r in vision.predict(photo)])
