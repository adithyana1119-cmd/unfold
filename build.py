"""Copies the Unfold page into public/ and switches it to the online version.
Run: python3 build.py path/to/index.html   (only needed when the page changes)"""
import sys, pathlib

src = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'index.html').read_text()
swaps = [
    ('Saved privately to your Claude account, so it follows you across devices.',
     'Saved to your Unfold account, so it follows you to any device.'),
    ('Saved on this device only. Open Unfold while signed in to Claude to keep it across devices.',
     'Saved on this device only. Sign in with Google (top right) to keep it across devices.'),
    ("The AI isn\\'t available in this view yet. Try the worked examples.",
     "The AI isn\\'t reachable right now. Try again in a moment."),
]
for a, b in swaps:
    if a in src:
        src = src.replace(a, b)
    else:
        print('note: text not found:', a[:60])

tag = '<script src="/online.js"></script>\n'
if '/online.js' not in src:
    i = src.index('<script')
    src = src[:i] + tag + src[i:]
if '<link rel="icon"' not in src:
    src = src.replace('</title>', '</title>\n<link rel="icon" href="/favicon.svg">\n<meta name="description" content="Unfold turns any A Level or IGCSE question into step-by-step visual explanations, with notes, a planner and progress tracking.">', 1)
pathlib.Path('public/index.html').write_text(src)
print('public/index.html written,', len(src), 'bytes')
