import json
from cbb import run

def test_historical_metadata_is_versioned_and_timestamped(monkeypatch,tmp_path):
    monkeypatch.setattr(run,'ROOT',tmp_path);(tmp_path/'data').mkdir()
    report={'version':run.VERSION,'generated_at':'2026-12-01T10:00Z','chronological_holdouts':{'2026':{'games':6192}}}
    (tmp_path/'data/daily-report.json').write_text(json.dumps(report))
    metrics,source=run.validation_snapshot()
    assert metrics==report['chronological_holdouts']
    assert source['generated_at']==report['generated_at'] and source['matches_forecast_version']

def test_old_version_cannot_be_presented_as_current_validation(monkeypatch,tmp_path):
    monkeypatch.setattr(run,'ROOT',tmp_path);(tmp_path/'data').mkdir()
    (tmp_path/'data/daily-report.json').write_text(json.dumps({'version':'old','chronological_holdouts':{'old':{'games':999}}}))
    metrics,source=run.validation_snapshot()
    assert metrics=={} and not source['matches_forecast_version']
    assert source['status']=='awaiting_matching_daily_diagnostics'

def test_missing_or_bad_diagnostics_do_not_block_live_prediction(monkeypatch,tmp_path):
    monkeypatch.setattr(run,'ROOT',tmp_path);(tmp_path/'data').mkdir()
    assert run.validation_snapshot()[0]=={}
    for content in ['not json','[]','null','{"version":"current"}']:
        (tmp_path/'data/daily-report.json').write_text(content)
        assert run.validation_snapshot()[0]=={}
    bad={'version':run.VERSION,'generated_at':float('nan'),'chronological_holdouts':{'brier':float('nan')}}
    (tmp_path/'data/daily-report.json').write_text(json.dumps(bad))
    metrics,source=run.validation_snapshot()
    assert metrics=={}
    json.dumps(source,allow_nan=False)
