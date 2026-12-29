"""Tests for the studio worker's routing, with the song and stems handlers faked.

Runs in the image build (against the real song_handler.py) and locally against a stand-in:
    SONG_HANDLER=fake_song.py STEMS_DIR=../stems-worker python -m unittest test_studio
"""

import importlib.util
import os
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = os.environ.get("STUDIO_HANDLER", os.path.join(HERE, "handler.py"))
spec = importlib.util.spec_from_file_location("studio", PATH)
studio = importlib.util.module_from_spec(spec)
spec.loader.exec_module(studio)

STEMS_INPUT = {"task": "stems", "audio_url": "https://x.public.blob.vercel-storage.com/a.wav", "outputs": {}}


class Fakes(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.saved = (studio.song.handler, studio.stems.handler, studio.gpu_free_bytes, studio.free_comfy, studio.release_gpu, studio.time.sleep)
        def fake_song(job):
            self.calls.append(("song", job))
            return {"files": []} if "workflow" in job["input"] else {"status": "ready", "comfyui": {}}

        studio.song.handler = fake_song
        self.stem_results = [{"stems": {}}]
        studio.stems.handler = lambda job: self.calls.append(("stems", job)) or self.stem_results.pop(0)
        self.free = [None]
        studio.gpu_free_bytes = lambda: self.free.pop(0) if len(self.free) > 1 else self.free[0]
        studio.free_comfy = lambda: self.calls.append(("free",)) or True
        studio.release_gpu = lambda: self.calls.append(("release",))
        studio.time.sleep = lambda s: None

    def tearDown(self):
        studio.song.handler, studio.stems.handler, studio.gpu_free_bytes, studio.free_comfy, studio.release_gpu, studio.time.sleep = self.saved

    def kinds(self):
        return [call[0] for call in self.calls]


class Routing(Fakes):
    def test_a_split_goes_to_the_stems_worker(self):
        self.assertEqual(studio.handler({"input": STEMS_INPUT}), {"stems": {}})
        self.assertEqual(self.kinds(), ["stems", "release"])

    def test_an_untagged_split_is_recognised_too(self):
        job = {"input": {"audio_url": "https://x/a.wav", "outputs": {}}}
        studio.handler(job)
        self.assertEqual(self.kinds()[0], "stems")

    def test_a_song_goes_to_the_song_worker_unchanged(self):
        self.assertEqual(studio.handler({"input": {"workflow": {"1": {}}}}), {"files": []})
        self.assertEqual(self.kinds(), ["song"])

    def test_the_health_check_says_it_can_split(self):
        result = studio.handler({"input": {"health_check": True}})
        self.assertEqual(result["status"], "ready")
        self.assertIn("htdemucs", result["stems"])

    def test_a_workflow_with_a_stray_audio_url_is_still_a_song(self):
        studio.handler({"input": {"workflow": {"1": {}}, "audio_url": "https://x"}})
        self.assertEqual(self.kinds(), ["song"])


class Memory(Fakes):
    def test_plenty_of_memory_leaves_comfyui_alone(self):
        self.free = [20 * 1024**3]
        studio.handler({"input": STEMS_INPUT})
        self.assertNotIn("free", self.kinds())

    def test_a_full_card_unloads_comfyui_first(self):
        self.free = [1 * 1024**3, 1 * 1024**3, 12 * 1024**3]
        studio.handler({"input": STEMS_INPUT})
        self.assertEqual(self.kinds(), ["free", "stems", "release"])

    def test_running_out_frees_everything_and_tries_once_more(self):
        self.free = [20 * 1024**3]
        self.stem_results = [{"error": "CUDA out of memory: tried"}, {"stems": {"vocals": {}}}]
        self.assertEqual(studio.handler({"input": STEMS_INPUT}), {"stems": {"vocals": {}}})
        self.assertEqual(self.kinds(), ["stems", "release", "free", "stems", "release"])

    def test_other_failures_are_not_retried(self):
        self.stem_results = [{"error": "invalid input: audio_url is required"}]
        self.assertIn("error", studio.handler({"input": STEMS_INPUT}))
        self.assertEqual(self.kinds().count("stems"), 1)


class Environment(unittest.TestCase):
    def test_demucs_reads_the_baked_weights_offline(self):
        self.assertEqual(os.environ["HF_HUB_CACHE"], os.environ.get("STEMS_HF_CACHE", "/models/hf/hub"))
        self.assertEqual(os.environ["HF_HUB_OFFLINE"], "1")


if __name__ == "__main__":
    unittest.main()
