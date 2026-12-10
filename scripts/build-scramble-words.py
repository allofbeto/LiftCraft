"""Builds public/scramble-words.js: every dictionary word each Word Scramble level can spell.

The levels are read from public/academy.js, so run this again after changing them:
    python3 scripts/build-scramble-words.py

Words come from the system dictionary (Webster's Second, public domain). It lists few plurals or
past tenses, so those are added from the words it does list. The result is generous on purpose: a
wrong word costs the player a flame, so accepting an odd one is better than refusing a real one.
"""
import collections
import pathlib
import re

root = pathlib.Path(__file__).resolve().parent.parent
levels = re.findall(r'^  \["([a-z ]+)", "[a-z ]*"\],$', (root / "public/academy.js").read_text(), re.M)

# lower case only: capitalised entries are names
base = {w for w in pathlib.Path("/usr/share/dict/words").read_text().split() if w.isalpha() and w.islower() and len(w) >= 2}
words = set(base)
for w in base:
    words.add(w + ("es" if w.endswith(("s", "x", "z", "ch", "sh")) else "s"))
    words.add(w + ("d" if w.endswith("e") else "ed"))
    if w.endswith("y") and w[-2] not in "aeiou":
        words.update((w[:-1] + "ies", w[:-1] + "ied"))
words = sorted(w for w in words if len(w) >= 3)

rows = []
for line in levels:
    letters = collections.Counter(line.split()[-1])
    rows.append(" ".join(w for w in words if not collections.Counter(w) - letters))

(root / "public/scramble-words.js").write_text(
    "// Built by scripts/build-scramble-words.py: don't edit. One line per Word Scramble level, in order.\n"
    "const SCRAMBLE_DICT = [\n" + "".join(f'  "{r}",\n' for r in rows) + "];\n"
)
print(f"{len(rows)} levels, {sum(len(r.split()) for r in rows)} words")
