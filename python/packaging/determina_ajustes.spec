# -*- mode: python ; coding: utf-8 -*-
"""Empaquetado de escritorio con PyInstaller (genera dist/DeterminaAjustes)."""

from PyInstaller.building.build_main import Analysis, EXE, PYZ, COLLECT

block_cipher = None

a = Analysis(
    ["..\\src\\determina_ajustes\\__main__.py"],
    pathex=["..\\src"],
    binaries=[],
    datas=[],
    hiddenimports=["PySide6.QtWidgets", "PySide6.QtCore", "PySide6.QtGui"],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)
exe = EXE(
    pyz,
    a.scripts,
    name="DeterminaAjustes",
    console=False,
    disable_windowed_traceback=False,
)
coll = COLLECT(exe, a.binaries, a.zipfiles, a.datas, name="DeterminaAjustes")
