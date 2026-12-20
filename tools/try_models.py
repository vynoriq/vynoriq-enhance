"""Quality test: run candidate models on one 1080x1920 frame and save 2160x3840 results.
Usage: python try_models.py <frame.png> <out_dir> <model_path>..."""
import sys, os, time
import torch, numpy as np
from PIL import Image
from spandrel import ModelLoader

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
img = np.asarray(Image.open(src).convert('RGB')).astype(np.float32) / 255
x = torch.from_numpy(img).permute(2, 0, 1)[None].cuda().half()
H, W = img.shape[:2]
for mp in sys.argv[3:]:
    m = ModelLoader().load_from_file(mp).eval().cuda().half()
    name = os.path.splitext(os.path.basename(mp))[0]
    with torch.no_grad():
        torch.cuda.synchronize(); t = time.time()
        # tile vertically to stay inside VRAM
        outs, step, pad = [], 480, 16
        for y0 in range(0, H, step):
            a, b = max(0, y0 - pad), min(H, y0 + step + pad)
            y = m(x[:, :, a:b]).float()
            s = m.scale
            outs.append(y[:, :, (y0 - a) * s:(y0 - a + min(step, H - y0)) * s])
        y = torch.cat(outs, 2).clamp(0, 1)
        torch.cuda.synchronize(); dt = time.time() - t
    y = torch.nn.functional.interpolate(y, size=(3840, 2160), mode='bicubic', antialias=True, align_corners=False).clamp(0, 1) if y.shape[2] != 3840 else y
    Image.fromarray((y[0].permute(1, 2, 0).cpu().numpy() * 255 + 0.5).astype(np.uint8)).save(os.path.join(out, name + '.png'))
    print(f'{name}: scale {m.scale}, {dt:.2f}s/frame')
