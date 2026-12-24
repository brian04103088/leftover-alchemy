"""Local, zero-shot ingredient suggestions. No photo or candidate is persisted."""
import io
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "models/vision_model_quantized.onnx"
LABELS = ROOT / "labels.npz"
_GATE = threading.BoundedSemaphore(1)


def available():
    return MODEL.is_file() and LABELS.is_file()


@lru_cache(maxsize=1)
def _model():
    import onnxruntime as rt
    rt.disable_telemetry_events()
    options = rt.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = rt.InferenceSession(str(MODEL), options, providers=["CPUExecutionProvider"])
    with np.load(LABELS, allow_pickle=False) as f:
        return session, f["names"], f["features"]


def _tensor(image):
    image = ImageOps.fit(image, (224, 224), method=Image.Resampling.BICUBIC)
    a = np.asarray(image, dtype=np.float32) / 255
    a = (a - [.48145466, .4578275, .40821073]) / [.26862954, .26130258, .27577711]
    return a.transpose(2, 0, 1).astype(np.float32)


def _has_detail(image):
    # JPEG noise and a uniform colour by themselves are not evidence of food.
    thumb = image.resize((48, 48), Image.Resampling.BOX)
    return np.asarray(thumb).std(axis=(0, 1)).max() >= 3


def _global_views(image):
    yield image
    if image.width != image.height:
        # CLIP's centre crop can lose an object's outline. Include the whole
        # composition on a neutral (roughly zero after normalisation) border.
        yield ImageOps.pad(image, (224, 224), method=Image.Resampling.BICUBIC,
                           color=(123, 117, 104))


def _choose(labels, whole_scores, patch_scores):
    """Rank the whole subject first. Isolated crop guesses need corroboration."""
    is_food = labels[:, 0] != ""
    whole = np.mean(whole_scores, axis=0)
    first, second = np.argsort(-whole)[:2]
    whole_background = whole[~is_food].max()
    primary = []
    # A crop confirming the global winner provides extra evidence where the
    # appearance also resembles a non-food object (e.g. textured surfaces).
    confirmed = any(np.argmax(row) == first for row in patch_scores)
    required_gap = .008 if confirmed else .012
    # These are cosine similarities, not percentages or calibrated probabilities.
    if (is_food[first] and whole[first] >= .24 and whole[first] - whole[second] >= .004
            and whole[first] - whole_background >= required_gap
            and any(np.argmax(row) == first for row in whole_scores)):
        primary.append(first)

    votes = {}
    for scores in patch_scores:
        winner, runner_up = np.argsort(-scores)[:2]
        margin = scores[winner] - scores[runner_up]
        if (is_food[winner] and winner not in primary and scores[winner] >= .26
                and margin >= .01 and scores[winner] - scores[~is_food].max() >= .02):
            votes.setdefault(winner, []).append(margin)

    extra = []
    for idx, margins in votes.items():
        # Accept a single strong patch only when a global view also puts
        # that ingredient in its first two predictions, ahead of background.
        supported = any(idx in np.argsort(-row)[:2] and row[idx] > row[~is_food].max()
                        for row in whole_scores)
        if len(margins) >= 2 or (supported and max(margins) >= .025):
            extra.append(idx)
    extra.sort(key=lambda idx: (len(votes[idx]), sum(votes[idx])), reverse=True)
    return [dict(name=str(labels[i, 0]), unit=str(labels[i, 1]), quantity=1)
            for i in (primary + extra)[:4]]


def predict(data: bytes) -> list[dict]:
    if not available():
        raise RuntimeError("尚未安裝本機辨識模型，可改用手動輸入。")
    if not _GATE.acquire(timeout=3):
        raise RuntimeError("辨識忙碌中，請稍後再試。")
    try:
        with Image.open(io.BytesIO(data)) as src:
            if src.width * src.height > 6_000_000 or min(src.size) < 32:
                raise ValueError("invalid photo size")
            image = ImageOps.exif_transpose(src).convert("RGB")
        if not _has_detail(image):
            return []
        model, labels, features = _model()

        def score(view):
            embedding = model.run(None, {"pixel_values": _tensor(view)[None]})[0][0]
            return features @ (embedding / max(np.linalg.norm(embedding), 1e-8))

        whole = [score(view) for view in _global_views(image)]
        w, h = image.size
        patches = []
        for x in (0, .38):
            for y in (0, .38):
                view = image.crop((int(x*w), int(y*h), int((x+.62)*w), int((y+.62)*h)))
                if _has_detail(view):
                    patches.append(score(view))
        return _choose(labels, whole, patches)
    except Exception as exc:
        raise RuntimeError("無法讀取這張相片，請換張近照或手動輸入。") from exc
    finally:
        _GATE.release()
