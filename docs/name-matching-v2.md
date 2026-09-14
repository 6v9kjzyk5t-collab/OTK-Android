# Name matching v2

Goal: validate the product identity from the label without requiring literal equality with the catalog display name.

Rules:
- SAP selects the expected catalog position.
- Packaging volume, generic category words and brand spelling variants do not participate in product identity.
- Strong product grades such as HVLP/HLP/CLP/VMGZ are matched canonically.
- Other products are matched by a compact canonical product core, so `Gazpromneft Cutoil GR 7` matches catalog `СОЖ Gazpromneft Cutoil GR7 205л`.
- Tare and net weight remain independent checks.
