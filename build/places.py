"""Usage: python3 build/places.py 2024_Gaz_place_national.zip 2024_Gaz_zcta_national.zip

Source: https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/
"""
import csv
import io
import json
import re
import sys
import zipfile
from pathlib import Path


def gazetteer(path):
    with zipfile.ZipFile(path) as archive:
        with archive.open(archive.namelist()[0]) as data:
            rows = csv.DictReader(io.TextIOWrapper(data, encoding="utf-8"), delimiter="\t")
            rows.fieldnames = [key.strip() for key in rows.fieldnames]
            for row in rows:
                yield row, round(float(row["INTPTLAT"]), 5), round(float(row["INTPTLONG"]), 5)


places = []
for row, lat, lon in gazetteer(sys.argv[1]):
    state = row["USPS"]
    if state == "PR":
        continue
    name = re.sub(r" (city and borough|city|village|town|CDP|borough|municipality|unified government)$", "", row["NAME"])
    if name == "Urban Honolulu" and state == "HI":
        name = "Honolulu"
    places.append([name + ", " + state, lat, lon])
assert len(set(p[0][-2:] for p in places)) == 51
for row, lat, lon in gazetteer(sys.argv[2]):
    places.append([row["GEOID"], lat, lon])
Path("public/places.json").write_text(json.dumps(places, separators=(",", ":")))
