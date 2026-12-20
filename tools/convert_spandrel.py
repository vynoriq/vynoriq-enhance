"""Convert any spandrel-loadable SR model (e.g. 2xNomosUni_span_multijpg_ldl) to ncnn for realesrgan-ncnn-vulkan.
Usage: VE_PNNX=<pnnx dir> python convert_spandrel.py <model.safetensors|pth> <out_dir> <ncnn_name>"""
import os, sys, re
import torch
from spandrel import ModelLoader


def main():
    mp, out, name = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), sys.argv[3]
    if os.environ.get('VE_PNNX'):
        sys.path.insert(0, os.environ['VE_PNNX'])
    import pnnx
    m = ModelLoader().load_from_file(mp).eval().model.float()
    # The 2022 ncnn inside realesrgan-ncnn-vulkan has no MemoryData layer, so SPAN's
    # "(x - mean) * img_range" is turned into an exact 1x1 convolution in front of the model.
    if getattr(m, 'is_norm', False):
        mean = m.mean.view(3).float(); r = float(m.img_range)
        pre = torch.nn.Conv2d(3, 3, 1, bias=True)
        with torch.no_grad():
            pre.weight.copy_(torch.eye(3).view(3, 3, 1, 1) * r)
            pre.bias.copy_(-mean * r)
        del m.no_norm; m.register_buffer('no_norm', torch.zeros(1))
        from collections import OrderedDict; m = torch.nn.Sequential(OrderedDict(pre=pre, net=m)).eval()
    work = os.path.join(out, '_work', name); os.makedirs(work, exist_ok=True)
    here = os.getcwd(); os.chdir(work)
    x = torch.rand(1, 3, 64, 64)
    with torch.no_grad():
        torch.jit.trace(m, x).save('m.pt')
    pnnx.convert('m.pt', x, ncnnparam='model.param', ncnnbin='model.bin', fp16=True)
    os.chdir(here)
    prm = open(os.path.join(work, 'model.param')).read()
    prm = re.sub(r'\bin0\b', 'data', prm)
    prm = re.sub(r'\bout0\b', 'output', prm)
    open(os.path.join(out, name + '.param'), 'w').write(prm)
    os.replace(os.path.join(work, 'model.bin'), os.path.join(out, name + '.bin'))
    print('ok', name)


if __name__ == '__main__':
    main()
