"""Convert realesr-general-x4v3 (+ wdn) into ncnn models at fixed denoise levels.

Real-ESRGAN's own -dn blends the two weight sets: w = dn*general + (1-dn)*wdn.
We bake 5 levels so the ncnn engine can pick one: dn0, dn25, dn50, dn75, dn100.
Usage: python convert_general_x4v3.py <downloads_dir> <out_models_dir>
"""
import os, sys, subprocess, re
import torch
import torch.nn as nn
import torch.nn.functional as F


class SRVGGNetCompact(nn.Module):  # same layout as basicsr / Real-ESRGAN (BSD-3)
    def __init__(self, num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=32, upscale=4):
        super().__init__()
        self.upscale = upscale
        self.body = nn.ModuleList()
        self.body.append(nn.Conv2d(num_in_ch, num_feat, 3, 1, 1))
        self.body.append(nn.PReLU(num_parameters=num_feat))
        for _ in range(num_conv):
            self.body.append(nn.Conv2d(num_feat, num_feat, 3, 1, 1))
            self.body.append(nn.PReLU(num_parameters=num_feat))
        self.body.append(nn.Conv2d(num_feat, num_out_ch * upscale * upscale, 3, 1, 1))
        self.upsampler = nn.PixelShuffle(upscale)

    def forward(self, x):
        out = x
        for layer in self.body:
            out = layer(out)
        out = self.upsampler(out)
        return out + F.interpolate(x, scale_factor=self.upscale, mode='nearest')


def load(p):
    sd = torch.load(p, map_location='cpu', weights_only=True)
    return sd.get('params', sd.get('params_ema', sd))


def main():
    dl, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
    os.makedirs(out, exist_ok=True)
    a = load(os.path.join(dl, 'realesr-general-x4v3.pth'))
    b = load(os.path.join(dl, 'realesr-general-wdn-x4v3.pth'))
    if os.environ.get('VE_PNNX'):
        sys.path.insert(0, os.environ['VE_PNNX'])
    import pnnx
    for lvl in (0, 25, 50, 75, 100):
        dn = lvl / 100
        sd = {k: dn * a[k] + (1 - dn) * b[k] for k in a}
        m = SRVGGNetCompact().eval()
        m.load_state_dict(sd)
        x = torch.rand(1, 3, 64, 64)
        name = f'realesr-general-x4v3-dn{lvl}'
        work = os.path.join(out, '_work', name)
        os.makedirs(work, exist_ok=True)
        here = os.getcwd()
        os.chdir(work)
        torch.jit.trace(m, x).save('m.pt')
        pnnx.convert('m.pt', x, ncnnparam='model.param', ncnnbin='model.bin', fp16=True)
        os.chdir(here)
        # realesrgan-ncnn-vulkan reads blobs named "data" and "output"
        prm = open(os.path.join(work, 'model.param')).read()
        prm = re.sub(r'\bin0\b', 'data', prm)
        prm = re.sub(r'\bout0\b', 'output', prm)
        open(os.path.join(out, name + '.param'), 'w').write(prm)
        os.replace(os.path.join(work, 'model.bin'), os.path.join(out, name + '.bin'))
        print('ok', name)


if __name__ == '__main__':
    with torch.no_grad():
        main()
