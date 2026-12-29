"""Tests for the stems worker's request checks, transfers and job flow. Demucs itself is replaced
by a stand-in, so these run anywhere; the Docker build runs them and fails if any fails."""

import json
import os
import tempfile
import unittest
from unittest import mock

import handler

TOKEN = "vercel_blob_client_store123_abc"


def good_input(**changes):
    data = {
        "audio_url": "https://store123.public.blob.vercel-storage.com/stems-in/abc.wav",
        "model": "htdemucs",
        "bitrate": 192,
        "outputs": {name: {"pathname": f"stems-out/abc/{name}.mp3", "token": TOKEN} for name in handler.STEMS},
    }
    data.update(changes)
    return data


class FakeResponse:
    def __init__(self, status=200, body=b"", payload=None, headers=None):
        self.status_code = status
        self._body = body
        self._payload = payload
        self.headers = headers or {}
        self.text = json.dumps(payload) if payload is not None else body.decode("latin1")

    def json(self):
        return self._payload

    def iter_content(self, chunk_size=1):
        for start in range(0, len(self._body), chunk_size):
            yield self._body[start : start + chunk_size]

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class FakeSession:
    def __init__(self, get_response=None, put_responses=None):
        self.get_response = get_response
        self.put_responses = list(put_responses or [])
        self.puts = []

    def get(self, url, **kwargs):
        self.got = url
        return self.get_response

    def put(self, url, data=None, headers=None, **kwargs):
        self.puts.append({"url": url, "headers": headers, "body": data.read()})
        return self.put_responses.pop(0)


class ValidateInput(unittest.TestCase):
    def test_accepts_a_good_request(self):
        settings = handler.validate_input(good_input())
        self.assertEqual(settings["model"], "htdemucs")
        self.assertEqual(set(settings["outputs"]), set(handler.STEMS))

    def test_only_fetches_from_blob_storage_over_https(self):
        for url in ["http://store123.public.blob.vercel-storage.com/a.wav", "https://evil.example/a.wav", "https://public.blob.vercel-storage.com.evil.example/a.wav", "file:///etc/passwd"]:
            with self.assertRaises(handler.InputError, msg=url):
                handler.validate_input(good_input(audio_url=url))

    def test_refuses_unknown_models_and_bitrates(self):
        with self.assertRaises(handler.InputError):
            handler.validate_input(good_input(model="mdx_extra"))
        for bitrate in [64, 400, "192"]:
            with self.assertRaises(handler.InputError):
                handler.validate_input(good_input(bitrate=bitrate))

    def test_needs_one_client_token_per_stem(self):
        outputs = good_input()["outputs"]
        del outputs["bass"]
        with self.assertRaises(handler.InputError):
            handler.validate_input(good_input(outputs=outputs))
        outputs = good_input()["outputs"]
        outputs["drums"]["token"] = "vercel_blob_rw_store123_secret"
        with self.assertRaises(handler.InputError):
            handler.validate_input(good_input(outputs=outputs))
        outputs = good_input()["outputs"]
        outputs["other"]["pathname"] = "../other.mp3"
        with self.assertRaises(handler.InputError):
            handler.validate_input(good_input(outputs=outputs))


class Transfers(unittest.TestCase):
    def test_download_streams_to_a_file(self):
        session = FakeSession(get_response=FakeResponse(body=b"RIFF" + b"x" * 5000))
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "in")
            self.assertEqual(handler.download("https://x/a.wav", path, session), 5004)
            self.assertEqual(os.path.getsize(path), 5004)

    def test_download_refuses_oversized_files(self):
        with tempfile.TemporaryDirectory() as folder:
            big = FakeSession(get_response=FakeResponse(body=b"x" * 3000))
            with self.assertRaises(RuntimeError):
                handler.download("https://x/a.wav", os.path.join(folder, "in"), big, max_bytes=1000)
            declared = FakeSession(get_response=FakeResponse(body=b"x", headers={"content-length": "999999"}))
            with self.assertRaises(RuntimeError):
                handler.download("https://x/a.wav", os.path.join(folder, "in"), declared, max_bytes=1000)
            missing = FakeSession(get_response=FakeResponse(status=404))
            with self.assertRaises(RuntimeError):
                handler.download("https://x/a.wav", os.path.join(folder, "in"), missing)

    def test_upload_puts_with_the_client_token(self):
        session = FakeSession(put_responses=[FakeResponse(payload={"url": "https://store123.public.blob.vercel-storage.com/stems-out/abc/vocals.mp3"})])
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "vocals.mp3")
            with open(path, "wb") as out:
                out.write(b"ID3" + b"m" * 100)
            url = handler.upload(path, {"pathname": "stems-out/abc/vocals.mp3", "token": TOKEN}, session)
        self.assertTrue(url.endswith("/vocals.mp3"))
        put = session.puts[0]
        self.assertEqual(put["url"], "https://vercel.com/api/blob/?pathname=stems-out%2Fabc%2Fvocals.mp3")
        self.assertEqual(put["headers"]["authorization"], f"Bearer {TOKEN}")
        self.assertEqual(put["headers"]["x-content-type"], "audio/mpeg")
        self.assertEqual(put["headers"]["x-add-random-suffix"], "0")
        self.assertEqual(put["headers"]["x-content-length"], "103")
        self.assertEqual(put["body"][:3], b"ID3")

    @mock.patch("handler.time.sleep", lambda seconds: None)
    def test_upload_retries_server_errors_but_not_refusals(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "a.mp3")
            with open(path, "wb") as out:
                out.write(b"ID3")
            flaky = FakeSession(put_responses=[FakeResponse(status=503, body=b"busy"), FakeResponse(payload={"url": "https://s.public.blob.vercel-storage.com/a.mp3"})])
            self.assertTrue(handler.upload(path, {"pathname": "a.mp3", "token": TOKEN}, flaky).startswith("https://"))
            self.assertEqual(len(flaky.puts), 2)
            refused = FakeSession(put_responses=[FakeResponse(status=403, body=b"token expired")])
            with self.assertRaises(RuntimeError) as caught:
                handler.upload(path, {"pathname": "a.mp3", "token": TOKEN}, refused)
            self.assertIn("403", str(caught.exception))
            self.assertEqual(len(refused.puts), 1)


class Flow(unittest.TestCase):
    def test_health_check_does_no_work(self):
        with mock.patch("handler.download") as download:
            result = handler.handler({"input": {"health_check": True}})
        self.assertEqual(result["status"], "ready")
        download.assert_not_called()

    def test_bad_input_is_reported_not_raised(self):
        result = handler.handler({"input": good_input(audio_url="https://evil.example/a.wav")})
        self.assertIn("invalid input", result["error"])

    def test_a_job_downloads_separates_and_uploads_every_stem(self):
        def fake_separate(path, model, bitrate, workdir):
            files = {}
            for index, name in enumerate(handler.STEMS):
                out = os.path.join(workdir, f"{name}.mp3")
                with open(out, "wb") as stream:
                    stream.write(b"ID3" + bytes(10 * (index + 1)))
                files[name] = (out, 0.5 if name != "vocals" else 0.0)
            return 61.5, files

        uploaded = []

        def fake_upload(path, target, session=None):
            uploaded.append(target["pathname"])
            return f"https://store123.public.blob.vercel-storage.com/{target['pathname']}"

        with mock.patch("handler.download", return_value=1000) as download, mock.patch("handler.separate", side_effect=fake_separate), mock.patch("handler.upload", side_effect=fake_upload):
            result = handler.handler({"input": good_input()})
        download.assert_called_once()
        self.assertEqual(sorted(uploaded), sorted(f"stems-out/abc/{name}.mp3" for name in handler.STEMS))
        self.assertEqual(result["seconds"], 61.5)
        self.assertEqual(result["stems"]["vocals"]["peak"], 0.0)
        self.assertEqual(result["stems"]["bass"]["bytes"], 3 + 30)
        self.assertTrue(result["stems"]["drums"]["url"].endswith("/drums.mp3"))

    def test_a_failure_comes_back_as_an_error(self):
        with mock.patch("handler.download", return_value=10), mock.patch("handler.separate", side_effect=RuntimeError("CUDA error: out of memory")):
            result = handler.handler({"input": good_input()})
        self.assertTrue(result["error"].startswith("CUDA out of memory"))


if __name__ == "__main__":
    unittest.main()
