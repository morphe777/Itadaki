"""R-IMPORT-01: a dataset (`itadaki import`) completes the base, it never overwrites what is already there."""

from __future__ import annotations

import json

from itadaki.cli import main


def dataset(tmp_path, **data):
    p = tmp_path / "dataset.json"
    p.write_text(json.dumps(data), encoding="utf-8")
    return str(p)


def test_R_IMPORT_01_dataset_completes_never_overwrites(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("ITADAKI_DATA_DIR", str(tmp_path / "data"))
    first = dataset(
        tmp_path,
        recipes=[{"name": "Gratin test", "status": "to_test", "ingredients": [], "steps": []}],
        ideas=[{"name": "Tarte test"}],
        config={"habits": [{"name": "Oeufs test", "category": ""}], "shopping_categories": ["Rayon A"]},
    )
    assert main(["import", first]) == 0
    assert json.loads(capsys.readouterr().out.strip().splitlines()[-1]) == {"recipes": 1, "components": 0, "ideas": 1}

    # Same names again, and other settings: nothing doubled, settings already set are kept.
    second = dataset(
        tmp_path,
        recipes=[{"name": "gratin TEST", "status": "to_test", "ingredients": [], "steps": []}],
        ideas=[{"name": "Tarte test"}, {"name": "Soupe test"}],
        config={"habits": [{"name": "Lait test", "category": ""}], "consumables": [{"name": "Piles", "category": ""}]},
    )
    assert main(["import", second]) == 0
    assert json.loads(capsys.readouterr().out.strip().splitlines()[-1]) == {"recipes": 0, "components": 0, "ideas": 1}

    from itadaki.config import Settings
    from itadaki.db import Database
    from itadaki.services import get_config

    with Database(Settings().db_path).sessions.begin() as s:
        cfg = get_config(s)
    assert [h.name for h in cfg.habits] == ["Oeufs test"]  # set by the first import: kept
    assert [c.name for c in cfg.consumables] == ["Piles"]  # still empty before: filled
    assert cfg.shopping_categories == ["Rayon A"]
