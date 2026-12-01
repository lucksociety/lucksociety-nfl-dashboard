import io,urllib.error
from unittest.mock import patch
import pytest
from cbb import sources as S

def test_expired_release_redirect_retries_a_new_original_url(tmp_path):
    calls=[];frame=object()
    def open_(req,timeout):
        calls.append(req)
        assert req.get_header('Cache-control')=='no-cache'
        if len(calls)==1:raise urllib.error.HTTPError(req.full_url,618,'jwt:expired',{},None)
        return io.BytesIO(b'valid parquet')
    with patch.object(S.urllib.request,'urlopen',open_),patch.object(S.pd,'read_parquet',return_value=frame),patch.object(S.time,'sleep'):
        assert S.download_frame('team',2027,tmp_path,refresh=True)is frame
    assert len(calls)==2 and calls[0].full_url!=calls[1].full_url
    assert all(r.full_url.startswith(S.RELEASE)for r in calls)
    assert (tmp_path/'team_box_2027.parquet').read_bytes()==b'valid parquet'

def test_real_missing_archive_keeps_404_semantics_without_retries(tmp_path):
    def open_(req,timeout):raise urllib.error.HTTPError(req.full_url,404,'missing',{},None)
    with patch.object(S.urllib.request,'urlopen',side_effect=open_)as call,pytest.raises(urllib.error.HTTPError)as error:
        S.download_frame('team',2028,tmp_path,refresh=True)
    assert error.value.code==404 and call.call_count==1

def test_failed_refresh_never_overwrites_or_silently_uses_old_cache(tmp_path):
    path=tmp_path/'team_box_2027.parquet';path.write_bytes(b'previous validated cache')
    def open_(req,timeout):raise urllib.error.HTTPError(req.full_url,618,'expired',{},None)
    with patch.object(S.urllib.request,'urlopen',side_effect=open_)as call,patch.object(S.time,'sleep'),pytest.raises(urllib.error.HTTPError):
        S.download_frame('team',2027,tmp_path,refresh=True)
    assert call.call_count==3 and path.read_bytes()==b'previous validated cache'
    with patch.object(S.urllib.request,'urlopen',return_value=io.BytesIO(b'invalid')),patch.object(S.pd,'read_parquet',side_effect=ValueError('invalid')),pytest.raises(ValueError):
        S.download_frame('team',2027,tmp_path,refresh=True)
    assert path.read_bytes()==b'previous validated cache'

def test_historical_cache_does_not_download_unnecessarily(tmp_path):
    (tmp_path/'team_box_2026.parquet').write_bytes(b'existing')
    with patch.object(S.urllib.request,'urlopen',side_effect=AssertionError('network')),patch.object(S.pd,'read_parquet',return_value='frame'):
        assert S.download_frame('team',2026,tmp_path)=='frame'
