"""Export a spandrel-loadable SR model to ONNX (dynamic H/W), fp32 weights.
Usage: [VE_LIB=<dir with onnx>] python export_onnx.py <model> <out.onnx>"""
import os, sys
if os.environ.get('VE_LIB'):
    sys.path.insert(0, os.environ['VE_LIB'])
import torch
from spandrel import ModelLoader

m = ModelLoader().load_from_file(sys.argv[1]).eval().model.float()
x = torch.rand(1, 3, 256, 256)
torch.onnx.export(m, x, sys.argv[2], input_names=['input'], output_names=['output'], opset_version=17,
                  dynamic_axes={'input': {2: 'h', 3: 'w'}, 'output': {2: 'h2', 3: 'w2'}}, dynamo=False)
print('ok', sys.argv[2])
