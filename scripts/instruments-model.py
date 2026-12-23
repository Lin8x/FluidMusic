#!/usr/bin/env python3
"""Packs the YAMNet sound model into apps/desktop/public/models/instruments.bin.

The Now playing visuals use it to hear which instruments are playing (see
apps/desktop/src/lib/instruments and the Android app's data/InstrumentModel.kt).
Weights are stored as 8-bit integers with one scale per output channel, batch
normalisation is folded in, and only the singing and music classes are kept,
so the file is about 3.5 MB instead of 15.

  pip install h5py numpy
  curl -O https://storage.googleapis.com/audioset/yamnet.h5
  python3 scripts/instruments-model.py yamnet.h5

YAMNet is by Google, Apache License 2.0:
https://github.com/tensorflow/models/tree/master/research/audioset/yamnet

File layout, little-endian: "FMI1"; then as float32, per layer, the scales and
biases of each output channel; then as int8, per layer, the weights.
"""
import pathlib
import sys

import h5py
import numpy as np

# The AudioSet classes kept: Singing (24) to Scary music (276).
FIRST, LAST = 24, 276
OUT = pathlib.Path(__file__).resolve().parent.parent / "apps/desktop/public/models/instruments.bin"


def main(src: str) -> None:
    f = h5py.File(src, "r")
    floats, ints = [], []

    def add(weights, bias):
        """weights: (inputs, outputs), or (9, channels) for a depthwise layer."""
        scale = np.maximum(np.abs(weights).max(axis=0) / 127, 1e-12).astype(np.float32)
        floats.extend([scale, bias.astype(np.float32)])
        ints.append(np.clip(np.round(weights / scale), -127, 127).astype(np.int8))

    def conv(layer, kind):
        p = f"{layer}/{kind}"
        name = "depthwise_kernel:0" if kind == "depthwise_conv" else "kernel:0"
        kernel = f[f"{p}/{p}/{name}"][()]
        bn = f"{p}/bn/{p}/bn"
        beta, mean, var = (f[f"{bn}/{k}:0"][()] for k in ("beta", "moving_mean", "moving_variance"))
        g = 1 / np.sqrt(var + 1e-4)
        add(kernel.reshape(-1, len(beta)) * g, beta - mean * g)

    conv("layer1", "conv")
    for i in range(2, 15):
        conv(f"layer{i}", "depthwise_conv")
        conv(f"layer{i}", "pointwise_conv")
    add(f["logits/logits/kernel:0"][()][:, FIRST : LAST + 1], f["logits/logits/bias:0"][()][FIRST : LAST + 1])

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(b"FMI1" + b"".join(x.astype("<f4").tobytes() for x in floats) + b"".join(x.tobytes() for x in ints))
    print(f"{OUT}: {OUT.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "yamnet.h5")
