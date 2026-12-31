"""Offline checks for drainage and the generated radius artifact."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from build_radius import Image, build, route


class RadiusTests(unittest.TestCase):
    def test_flow(self):
        n = 9
        for heights in ([k % n for k in range(n*n)], [10]*40 + [0] + [10]*40):
            parent, area, filled = route(heights, n)
            counts = [0]*len(parent)
            for start in range(len(parent)):
                k = start
                seen = set()
                while k != -1:
                    self.assertNotIn(k, seen)
                    seen.add(k)
                    counts[k] += 1
                    j = parent[k]
                    if j != -1:
                        self.assertLessEqual(filled[j], filled[k])
                        self.assertLessEqual(abs(j % n - k % n), 1)
                        self.assertLessEqual(abs(j // n - k // n), 1)
                    k = j
            self.assertEqual(area, counts)
        self.assertEqual(filled[40], 10)

    def test_input(self):
        for args in [(86, 1, 200), (0, -181, 200), (1, 1, 99), (1, 1, 50001)]:
            with self.assertRaises(ValueError):
                build(*args, 'Test', None, None)

    @patch('build_radius.subprocess.run')
    def test_tiles(self, curl):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out = root/'map'
            tile = Image.new('RGB', (256, 256), (128, 0, 0))
            curl.side_effect = lambda cmd, **kw: tile.save(cmd[-1], format='PNG')
            with self.assertRaisesRegex(ValueError, 'Insufficient relief'):
                build(0, 0, 100, 'Flat', out, root/'flat')
            for x in range(256):
                tile.paste((128, x, 0), (x, 0, x+1, 256))
            build(0, 179.9999, 1609.344, '</script>Test', out, root/'tiles', 'mi')
            meta = json.loads((out/'sources.json').read_text())
            self.assertEqual(meta['radius_m'], 1609.344)
            self.assertTrue(any('/0/' in t for t in meta['tiles']))
            self.assertNotIn('</script>Test', (out/'index.html').read_text())
            with self.assertRaisesRegex(ValueError, 'empty'):
                build(0, 0, 100, 'Test', out, root/'tiles')


if __name__ == '__main__':
    unittest.main()
