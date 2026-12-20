"""Export the bundled SR models to ONNX with uint8 RGB in/out (HWC), so the app passes raw
ffmpeg rgb24 frames straight in and out with no per-pixel JavaScript work.

  input : uint8 [H, W, 3]   (dynamic H, W)
  output: uint8 [H*s, W*s, 3]

Usage (ComfyUI embedded python, -I):
  set VE_LIB=<dir with onnx>   (pip install --target <dir> --no-deps onnx)
  python -I export_onnx_u8.py <downloads_dir> <out_dir> [--fp16] [--natural-only]

Makes:
  natural_x2.onnx            2xNomosUni_span_multijpg_ldl (Phhofm, CC BY 4.0)
  anime_x4.onnx              realesr-animevideov3 (BSD-3)
  sharp_x4_dn{0,25,50,75,100}.onnx  realesr-general-x4v3 blended with wdn-x4v3 (BSD-3),
                             same weight blend Real-ESRGAN's own -dn uses: w = dn*general + (1-dn)*wdn
"""
import os, sys
if os.environ.get('VE_LIB'):
    sys.path.append(os.environ['VE_LIB'])
import torch
import torch.nn as nn
import torch.nn.functional as F
from spandrel import ModelLoader

dl, out = sys.argv[1], sys.argv[2]
fp16 = '--fp16' in sys.argv
os.makedirs(out, exist_ok=True)


class U8(nn.Module):
    def __init__(self, m, half, tone=False):
        super().__init__()
        self.tone = tone
        self.m = m.half() if half else m.float()
        self.half = half

    def forward(self, x):
        y = x.permute(2, 0, 1).unsqueeze(0)
        y = (y.half() if self.half else y.float()) / 255.0
        src = y
        y = self.m(y)
        if self.tone:
            # 2x model only: SPAN darkens mid tones by 2-4%. Put back the source's broad brightness and
            # colour (31 px average, smaller than the app's 24 px tile padding on each side), keep the new detail.
            low = src - F.avg_pool2d(y, 2)
            low = F.avg_pool2d(low, (31, 1), 1, (15, 0), count_include_pad=False)  # two 1-D passes: same result, much faster
            low = F.avg_pool2d(low, (1, 31), 1, (0, 15), count_include_pad=False)
            y = y + F.interpolate(low, scale_factor=2, mode='nearest')
        y = (y.clamp(0, 1) * 255.0 + 0.5).float().floor().to(torch.uint8)
        return y[0].permute(1, 2, 0)


def export(model, path, tone=False):
    w = U8(model.eval(), fp16, tone).eval()
    x = torch.randint(0, 255, (96, 128, 3), dtype=torch.uint8)
    torch.onnx.export(w, x, path, input_names=['input'], output_names=['output'], opset_version=17,
                      dynamic_axes={'input': {0: 'h', 1: 'w'}, 'output': {0: 'h2', 1: 'w2'}}, dynamo=False)
    print('ok', path, os.path.getsize(path))


suf = '_fp16' if fp16 else ''
span = ModelLoader().load_from_file(os.path.join(dl, 'models', '2xNomosUni_span_multijpg_ldl.safetensors')).model
export(span, os.path.join(out, f'natural_x2{suf}.onnx'), tone=True)
if '--natural-only' in sys.argv:
    sys.exit()


def sd_of(p):
    d = torch.load(p, map_location='cpu', weights_only=True)
    return d.get('params_ema') or d.get('params') or d


g = sd_of(os.path.join(dl, 'realesr-general-x4v3.pth'))
wdn = sd_of(os.path.join(dl, 'realesr-general-wdn-x4v3.pth'))
for dn in (0, 25, 50, 75, 100):
    a = dn / 100.0
    sd = {k: a * g[k] + (1 - a) * wdn[k] for k in g}
    m = ModelLoader().load_from_state_dict(sd).model
    export(m, os.path.join(out, f'sharp_x4_dn{dn}{suf}.onnx'))

# anime_x4: realesr-animevideov3 (Real-ESRGAN, BSD-3), for cartoons / anime / game UI
an = ModelLoader().load_from_state_dict(sd_of(os.path.join(dl, 'realesr-animevideov3.pth'))).model
export(an, os.path.join(out, f'anime_x4{suf}.onnx'))
