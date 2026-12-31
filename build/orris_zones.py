"""Intersect Orris building outlines with FEMA NFHL polygons. Requires Shapely 2."""
import json
import subprocess
from pathlib import Path
from shapely.geometry import Polygon
from shapely.ops import unary_union

public = Path(__file__).resolve().parents[1] / 'public'
model = json.loads((public / 'orris.js').read_text()[11:].rstrip(';\n'))
endpoint = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query'
params = ('geometry=539600,4206800,540300,4207600&geometryType=esriGeometryEnvelope'
          '&inSR=26910&outSR=26910&spatialRel=esriSpatialRelIntersects'
          '&outFields=FLD_ZONE,ZONE_SUBTY&returnGeometry=true&f=json')
response = json.loads(subprocess.check_output(['curl', '-fsSL', '--max-time', '35', endpoint+'?'+params]))
if response.get('exceededTransferLimit') or response['spatialReference']['wkid'] != 26910:
    raise ValueError('Check FEMA coverage and projection')
areas = []
for feature in response['features']:
    attributes = feature['attributes']
    shape = Polygon()
    for ring in feature['geometry']['rings']:
        shape = shape.symmetric_difference(Polygon(ring).buffer(0))
    areas.append((attributes, shape))

zones = {}
for address in model['addr']:
    if address[3] < 0:
        continue
    coords = model['b'][address[3]]
    building = Polygon([(537100+x, 4209500-z) for x,z in zip(coords[::2], coords[1::2])])
    matches = [(attr, shape) for attr,shape in areas if building.intersection(shape).area > 0]
    if building.difference(unary_union([shape for _,shape in matches])).area > .001:
        raise ValueError('Incomplete coverage at '+address[0])
    kinds = set()
    for attr,_ in matches:
        if attr['FLD_ZONE'] != 'X':
            raise ValueError('Review new FEMA designation at '+address[0])
        kinds.add({'AREA OF MINIMAL FLOOD HAZARD':'minimal',
                   '0.2 PCT ANNUAL CHANCE FLOOD HAZARD':'shaded'}[attr['ZONE_SUBTY']])
    zones[address[0]] = 'split' if len(kinds)>1 else kinds.pop()
(public/'orris-zones.js').write_text('window.ORRIS_ZONES='+json.dumps(zones,indent=2)+';\n')
