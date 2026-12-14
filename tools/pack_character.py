"""뼈대가 들어간 캐릭터(GLB)와 동작 파일들을 GLB 하나로 합치고, 무늬 그림을 줄입니다.

쓰는 법:
  py -3.13 -I pack_character.py <rigged.glb> <out.glb> Idle=<idle.glb> Walk=<walk.glb> Run=<run.glb>

하는 일
1. rigged.glb의 모양(메시)과 뼈대(스킨)를 그대로 씁니다.
2. 다른 파일의 동작(애니메이션)을 뼈 이름으로 맞춰서 옮겨 옵니다.
3. 4K PNG 무늬 그림을 1024px JPEG로 줄입니다. (용량의 대부분이 이 그림입니다)
4. 쓰지 않는 TANGENT 데이터를 뺍니다.
"""
import io
import json
import struct
import sys

from PIL import Image

TEXTURE_SIZE = 1024
JPEG_QUALITY = 88
COMPONENTS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
BYTES = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}


def read_glb(path):
    data = open(path, 'rb').read()
    json_len = struct.unpack('<I', data[12:16])[0]
    doc = json.loads(data[20:20 + json_len])
    bin_start = 20 + json_len + 8
    bin_len = struct.unpack('<I', data[20 + json_len:24 + json_len])[0]
    return doc, data[bin_start:bin_start + bin_len]


def accessor_bytes(doc, blob, index):
    acc = doc['accessors'][index]
    view = doc['bufferViews'][acc['bufferView']]
    size = COMPONENTS[acc['type']] * BYTES[acc['componentType']]
    assert not view.get('byteStride') or view['byteStride'] == size, 'interleaved data is not supported'
    start = view.get('byteOffset', 0) + acc.get('byteOffset', 0)
    return blob[start:start + size * acc['count']]


def main():
    base_path, out_path = sys.argv[1], sys.argv[2]
    clips = [arg.split('=', 1) for arg in sys.argv[3:]]
    doc, blob = read_glb(base_path)

    # 새 BIN을 처음부터 다시 만듭니다: bufferView 하나씩 옮겨 담습니다.
    chunks, views = [], []

    def add_view(payload, extra=None):
        offset = sum(len(c) for c in chunks)
        pad = (-len(payload)) % 4
        chunks.append(payload + b'\x00' * pad)
        view = {'buffer': 0, 'byteOffset': offset, 'byteLength': len(payload)}
        if extra:
            view.update(extra)
        views.append(view)
        return len(views) - 1

    # 무늬 그림 줄이기
    image_views = {}
    for image in doc.get('images', []):
        view = doc['bufferViews'][image['bufferView']]
        start = view.get('byteOffset', 0)
        picture = Image.open(io.BytesIO(blob[start:start + view['byteLength']])).convert('RGB')
        picture.thumbnail((TEXTURE_SIZE, TEXTURE_SIZE), Image.LANCZOS)
        out = io.BytesIO()
        picture.save(out, 'JPEG', quality=JPEG_QUALITY, optimize=True)
        image_views[image['bufferView']] = out.getvalue()
        image['mimeType'] = 'image/jpeg'

    # TANGENT 빼기, 원래 들어 있던 동작(한 프레임짜리 자세) 빼기
    for mesh in doc['meshes']:
        for prim in mesh['primitives']:
            prim['attributes'].pop('TANGENT', None)
    doc['animations'] = []

    # 실제로 쓰는 accessor만 남깁니다
    used = set()
    for mesh in doc['meshes']:
        for prim in mesh['primitives']:
            used.update(prim['attributes'].values())
            if 'indices' in prim:
                used.add(prim['indices'])
    for skin in doc.get('skins', []):
        if 'inverseBindMatrices' in skin:
            used.add(skin['inverseBindMatrices'])

    old_accessors = doc['accessors']
    old_views = doc['bufferViews']
    accessors, remap = [], {}
    for index in sorted(used):
        acc = dict(old_accessors[index])
        old_view = old_views[acc['bufferView']]
        payload = accessor_bytes(doc, blob, index)
        extra = {'target': old_view['target']} if 'target' in old_view else None
        acc['bufferView'] = add_view(payload, extra)
        acc.pop('byteOffset', None)
        remap[index] = len(accessors)
        accessors.append(acc)
    for mesh in doc['meshes']:
        for prim in mesh['primitives']:
            prim['attributes'] = {k: remap[v] for k, v in prim['attributes'].items()}
            if 'indices' in prim:
                prim['indices'] = remap[prim['indices']]
    for skin in doc.get('skins', []):
        if 'inverseBindMatrices' in skin:
            skin['inverseBindMatrices'] = remap[skin['inverseBindMatrices']]
    for image in doc.get('images', []):
        image['bufferView'] = add_view(image_views[image['bufferView']])

    # 동작 옮겨 오기 (뼈 이름으로 짝을 맞춥니다)
    name_to_node = {node.get('name'): i for i, node in enumerate(doc['nodes'])}
    for clip_name, clip_path in clips:
        src, src_blob = read_glb(clip_path)
        anim = src['animations'][0]
        copied = {}

        def copy(index):
            if index not in copied:
                acc = dict(src['accessors'][index])
                acc['bufferView'] = add_view(accessor_bytes(src, src_blob, index))
                acc.pop('byteOffset', None)
                accessors.append(acc)
                copied[index] = len(accessors) - 1
            return copied[index]

        samplers, channels = [], []
        for channel in anim['channels']:
            bone = src['nodes'][channel['target']['node']].get('name')
            path = channel['target']['path']
            if bone not in name_to_node:
                continue
            sampler = anim['samplers'][channel['sampler']]
            if bone == 'Hips' and path == 'translation':      # 앞으로 걸어 나가는 동작인지 확인용
                acc = src['accessors'][sampler['output']]
                print(f'  {clip_name} Hips translation min {[round(v, 2) for v in acc["min"]]} max {[round(v, 2) for v in acc["max"]]}')
            samplers.append({'input': copy(sampler['input']), 'output': copy(sampler['output']),
                             'interpolation': sampler.get('interpolation', 'LINEAR')})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': name_to_node[bone], 'path': path}})
        doc['animations'].append({'name': clip_name, 'samplers': samplers, 'channels': channels})
        duration = max(src['accessors'][s['input']]['max'][0] for s in anim['samplers'])
        print(f'  {clip_name}: {len(channels)} channels, {duration:.2f}s')

    doc['accessors'] = accessors
    doc['bufferViews'] = views
    new_blob = b''.join(chunks)
    doc['buffers'] = [{'byteLength': len(new_blob)}]

    text = json.dumps(doc, separators=(',', ':')).encode('utf-8')
    text += b' ' * ((-len(text)) % 4)
    total = 12 + 8 + len(text) + 8 + len(new_blob)
    with open(out_path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
        f.write(struct.pack('<II', len(new_blob), 0x004E4942) + new_blob)
    triangles = sum(accessors[p['indices']]['count'] // 3 for m in doc['meshes'] for p in m['primitives'])
    print(f'  wrote {out_path}: {total:,} bytes, {triangles:,} triangles, clips {[a["name"] for a in doc["animations"]]}')


main()
