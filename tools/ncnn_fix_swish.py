"""Rewrite Swish layers (missing in the 2022 ncnn of realesrgan-ncnn-vulkan) as x * sigmoid(x).
Usage: python ncnn_fix_swish.py model.param"""
import sys

p = sys.argv[1]
lines = open(p).read().splitlines()
head, counts, body = lines[0], lines[1].split(), lines[2:]
nl, nb = int(counts[0]), int(counts[1])
out = []
for i, ln in enumerate(body):
    f = ln.split()
    if f and f[0] == 'Swish':
        name, a, b = f[1], f[4], f[5]
        out.append(f'Split sw_split_{i} 1 2 {a} sw_{i}_a sw_{i}_b')
        out.append(f'Sigmoid sw_sig_{i} 1 1 sw_{i}_b sw_{i}_s')
        out.append(f'BinaryOp sw_mul_{i} 2 1 sw_{i}_a sw_{i}_s {b} 0=2')
        nl += 2; nb += 3
    else:
        out.append(ln)
open(p, 'w').write('\n'.join([head, f'{nl} {nb}'] + out) + '\n')
print('fixed', p, nl, nb)
