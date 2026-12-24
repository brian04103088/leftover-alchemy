"""Download pinned ONNX weights. --labels is only needed when updating the vocabulary."""
from pathlib import Path
from hashlib import sha256
from urllib.request import urlopen
import sys

BACKEND = Path(__file__).resolve().parents[1] / "backend"
MODELS = BACKEND / "models"
BASE = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/"


def asset(name, checksum):
    target = MODELS / Path(name).name
    MODELS.mkdir(exist_ok=True)
    if target.exists() and sha256(target.read_bytes()).hexdigest() == checksum:
        return target
    print(f"下載 {name} …")
    with urlopen(BASE + name, timeout=120) as res:
        data = res.read(110_000_000)
    if sha256(data).hexdigest() != checksum:
        raise ValueError("模型校驗失敗")
    target.write_bytes(data)
    return target


if __name__ == "__main__":
    asset("onnx/vision_model_quantized.onnx","583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299")
    if "--labels" not in sys.argv:
        raise SystemExit(0)
    import numpy as np
    import onnxruntime as rt
    from tokenizers import Tokenizer

    rt.disable_telemetry_events()
    tokenizer = Tokenizer.from_file(str(asset("tokenizer.json","f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd"))).compile()
    model = rt.InferenceSession(str(asset("onnx/text_model_quantized.onnx","73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a")))
    labels = """番茄 顆 red tomatoes
雞蛋 顆 whole chicken eggs with shells
白飯 碗 steamed white rice
牛奶 瓶 milk bottle
蘑菇 包 fresh button mushrooms
香菇 朵 shiitake mushrooms
高麗菜 顆 green cabbage
青江菜 把 bok choy
青蔥 把 spring onions
玉米 根 corn on the cob
紅蘿蔔 根 carrots
洋蔥 顆 onions
馬鈴薯 顆 potatoes
雞胸肉 片 raw chicken breast
豬肉 份 raw pork slices
牛肉 份 fresh raw beef
鮭魚 片 raw salmon fillet
蝦仁 份 shrimps
菠菜 把 spinach
小黃瓜 條 cucumbers
豆腐 盒 white tofu
花椰菜 顆 broccoli
茄子 條 eggplants
南瓜 顆 pumpkin
青椒 顆 green bell pepper
甜椒 顆 red bell pepper
蒜頭 顆 garlic
生薑 塊 ginger root
麵條 份 noodles
吐司 片 sliced bread
起司 片 sliced cheese
香蕉 根 bananas
橘子 顆 mandarin oranges
蘋果 顆 apples
檸檬 顆 lemon
草莓 顆 strawberries
葡萄 份 grapes
地瓜 條 sweet potatoes
- - empty surface
- - kitchen utensils
- - person
- - paper and text
- - empty refrigerator
- - blank image
- - plastic containers
- - electronics
- - a room
- - a pet animal
- - a cat or dog
- - a wild animal
- - an insect
- - a house plant
- - flowers
- - a tree
- - an outdoor landscape
- - a building
- - a vehicle
- - a piece of furniture
- - a kitchen appliance
- - empty tableware
- - stationery
- - a hand tool
- - a toy
- - a sports ball
- - sports equipment
- - laundry
- - a piece of fabric
- - a carpet
- - a textured surface
- - a cleaning product
- - personal hygiene products
- - a plastic bag
- - rubbish"""
    normals, names = [], []
    for row in labels.splitlines():
        name, unit, phrase = row.split(" ", 2)
        names.append(["" if name == "-" else name,unit])
        vecs = []
        for prefix in ("a photo of ", "a close up photo of ", "a photo in a kitchen of "):
            tokens = tokenizer.encode(prefix+phrase).ids
            v = model.run(None, {"input_ids":np.array([tokens],dtype=np.int64)})[0][0]
            vecs.append(v/np.linalg.norm(v))
        v = sum(vecs)
        normals.append(v/np.linalg.norm(v))
    np.savez_compressed(BACKEND / "labels.npz", names=names, features=normals)
