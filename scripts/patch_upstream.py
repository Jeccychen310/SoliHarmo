"""Expose every independently synthesized harmony stem in upstream 3b35af8."""
import argparse
import shutil
from pathlib import Path

p=argparse.ArgumentParser()
p.add_argument('repository',type=Path)
p.add_argument('--dry-run',action='store_true')
a=p.parse_args()
f=a.repository/'infer-web.py'
backup=f.with_suffix('.py.original')
s=f.read_text(encoding='utf-8')
if 'harmony_tracks_v2:' in s:
    print('Multi-track patch is already installed.');raise SystemExit()
if 'harmony_only_v1' in s:
    if not backup.exists(): raise SystemExit('Restore a clean upstream infer-web.py at 3b35af8 before updating.')
    s=backup.read_text(encoding='utf-8')
start=s.index('def harmonizer(');end=s.index('# but2.click(',start)
old=s[start:end]
if 'audio1*.25 + audio2*.25 + audio3*.25 + audio4*.25' not in old: raise SystemExit('Unexpected source: use upstream commit 3b35af86fedee4e3e02e628a27090d582594b5c1.')
part=old.replace('    audio = None\n\n','').replace('        out1, audio1 = vc.vc_single(0, audio_input, transpose, None, "rmvpe", "", index, 0.75, 3, 0, 0.25, 0.33, timeLog)\n','')
part=part.replace('        for note in midi.instruments[0].notes:', '''        if not midi.instruments or not midi.instruments[0].notes:
            raise ValueError("No sung notes detected in the reference.")
        for note in midi.instruments[0].notes:''')
cut=part.index('        def transpose_func(')
part=part[:cut]+'''        def transpose_func(i, f0):
            track = harmonies[i]
            for j, (t1, h1) in enumerate(track):
                end = 100 + track[j+1][0] if j+1 < len(track) else len(f0)
                f0[100+t1:end] *= pow(2, (transpose+h1)/12)

        stems = []
        for i in range(len(harmonies)):
            try:
                message, audio = vc.vc_single(0, audio_input, partial(transpose_func, i), None, "rmvpe", "", index, 0.75, 3, 0, 0.25, 0.33, timeLog)
                if not isinstance(audio, tuple) or audio[0] is None or audio[1] is None or not len(audio[1]):
                    raise RuntimeError(message)
                stems.append(audio)
            except Exception as exc:
                print(f"Harmony voice {i+1} could not be rendered: {exc}")
                stems.append(None)
        if not any(track is not None for track in stems):
            raise RuntimeError("No harmony voice could be rendered. Check the engine log.")
        return ("harmony_tracks_v2:" + str(len(stems)), *stems)
    raise ValueError("Voice model has no usable index; configure the matching RVC index.")


'''
after=s[:start]+part+s[end:]
anchor='        output2 = gr.Audio(label="Output audio", interactive=False)\n        convert_button.click(\n            fn=harmonizer,'
if after.count(anchor)!=1 or after.count('outputs=[output1, output2],\n            api_name="harmonizer",')!=1:
    raise SystemExit('Cannot locate the upstream harmonizer controls. Use commit 3b35af8.')
after=after.replace(anchor,'''        harmony_outputs = [gr.Audio(label=f"Harmony voice {i+1}", interactive=False) for i in range(3)]
        convert_button.click(
            fn=harmonizer,''').replace('outputs=[output1, output2],\n            api_name="harmonizer",','outputs=[output1, *harmony_outputs],\n            api_name="harmonizer",')
compile(after,str(f),'exec')
if not a.dry_run:
    if not backup.exists(): shutil.copy2(f,backup)
    f.write_text(after,encoding='utf-8')
print('Multi-track patch valid.' if a.dry_run else 'Patched. Restart Gradio to load the three output slots.')
