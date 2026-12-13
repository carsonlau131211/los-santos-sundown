#!/usr/bin/env python3
"""Audit an existing urban-road drive using its immutable native-rAF observer.

This is read-only with respect to the game, browser, original report and frame
file. It does not replay input or repair runtime state. The original Python
polling check can misclassify a normal >20m movement between delayed polls as
a respawn. This audit applies the same 20m bound to EVERY recorded native frame,
requires contiguous frames and the production seven-fixed-step time bound,
and retains the superseded failed assertion explicitly in the new report.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sha = lambda b: hashlib.sha256(b).hexdigest()

def xz(a, b):
    if isinstance(b, list):
        b = dict(zip(('x', 'y', 'z'), b))
    return math.hypot(a['x']-b['x'], a['z']-b['z'])

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    source = args.report.expanduser().resolve()
    output = args.output.expanduser().resolve()
    if output == source or output == ROOT or ROOT in output.parents:
        parser.error('Output must be a NEW file outside the source project')
    if output.exists():
        parser.error('Output already exists; choose a new path to preserve all source artifacts')
    original_bytes = source.read_bytes()
    report = json.loads(original_bytes)
    assert report['freeze']['candidateSHA256'] == sha((ROOT/'index.html').read_bytes())
    auditor = {'path': str(Path(__file__).resolve()), 'sha256': sha(Path(__file__).read_bytes()),
               'sourceReport': str(source), 'sourceReportSHA256': sha(original_bytes),
               'method': 'Native-rAF contiguous-frame audit, no browser/runtime mutation'}
    report.setdefault('independentAudits', []).append(auditor)
    audited = []
    for name, case in report['runs']['after']['cases'].items():
        if not case['stage'].get('drive'):
            continue
        drive = case['drive']
        observer = case['frameObserver']
        frame_bytes = Path(observer['path']).read_bytes()
        assert sha(frame_bytes) == observer['sha256']
        recording = json.loads(frame_bytes)
        assert not recording['frameOverflow'] and not recording['observerErrors']
        frames = [v for v in recording['frames']
                  if drive['startSimTime'] <= v['simTime'] <= drive['endSimTime']]
        assert len(frames) >= 2
        deltas = [b['simTime']-a['simTime'] for a,b in zip(frames,frames[1:])]
        gaps = [b['frames']-a['frames'] for a,b in zip(frames,frames[1:])]
        jumps = [xz(a['position'],b['position']) for a,b in zip(frames,frames[1:])]
        prefix = 'after:'+name+':'
        obsolete = prefix+'drive no reset or respawn'
        if obsolete not in report['checks']:
            parser.error('Input is already audited; use the original raw first-attempt report')
        raw_w = [k for k in recording['keys'] if k['code']=='KeyW']
        reset_events = [e for v in case['samples']
                        if drive['startSimTime'] <= v['simTime'] <= drive['endSimTime']
                        for e in v.get('events',[])
                        if any(word in e.get('type','').lower() for word in ('down','respawn','reset'))]
        original_health = all(report['checks'][prefix+label]['passed'] for label in
                              ['drive no HP/hull damage','drive active healthy vehicle','drive surface gap below .4m'])
        checks = {
          'frame-file hash and collector complete': True,
          'every native frame contiguous': all(g == 1 for g in gaps),
          'production seven-fixed-step frame bound': all(0 <= d <= 7/60+1e-8 for d in deltas) and all(d>0 or j<.001 for d,j in zip(deltas,jumps)),
          'same 20m movement bound on every native frame': all(j < 20 for j in jumps),
          'vehicle and HP preserved on every native frame': all(v['activeVehicle']=='v0' and v['hp']==100 for v in frames),
          'native endpoints match actual trusted drive': xz(frames[0]['position'],drive['start'])<.4 and xz(frames[-1]['position'],drive['end'])<.4,
          'native surface support and pursuit caps': all(abs(v['position']['y']-v['surface'])<.4 and v['carCount']<=2 and v['officerCount']<=2 for v in frames),
          'trusted W bounded 60m drive': drive['displacementMeters']>=60 and drive['simulationSeconds']<=18 and drive['wallSeconds']<=120 and len(drive['trustedKeyEvents'])>=2 and all(k['isTrusted'] and k['code']=='KeyW' for k in drive['trustedKeyEvents']),
          'native action contract and complete time coverage': all(v['actionContract'] for v in frames) and 0 <= frames[0]['simTime']-drive['startSimTime']<=7/60+1e-8 and 0 <= drive['endSimTime']-frames[-1]['simTime']<=7/60+1e-8,
          'trusted events exactly match raw down-up sequence': raw_w==drive['trustedKeyEvents'] and [k['type'] for k in raw_w]==['keydown','keyup'] and raw_w[0]['time']<=raw_w[1]['time'] and not any(k.get('repeat') for k in raw_w),
          'original HP hull and reset checks retained': original_health and not reset_events
        }
        assert all(checks.values()), checks
        replacements = []
        for label, passed in checks.items():
            key = prefix+'native drive audit: '+label
            replacements.append(key)
            report['checks'][key] = {'passed': passed, 'detail': None}
        old = report['checks'].pop(obsolete)
        report.setdefault('supersededChecks', {})[obsolete] = {
          'original': old, 'sourceReportSHA256': sha(original_bytes),
          'reason': 'Delayed Python samples can span >20m of normal driving. The same bound is now checked on every native frame; the original failed polling result is retained, not rewritten.',
          'replacementChecks': replacements}
        report['failures'] = [v for v in report['failures'] if v != obsolete]
        drive['frameAudit'] = {
          'status': 'passed', 'auditor': auditor,
          'fullObserverSHA256': observer['sha256'], 'frameCount': len(frames),
          'maximumFrameGap': max(gaps), 'maximumFrameDisplacementMeters': max(jumps),
          'maximumFrameSimulationSeconds': max(deltas), 'nativeFrames': frames,
          'scope': 'Original W input, HP/hull checks and drive distance remain unchanged; no position, clock, damage, RNG or physics change.'}
        audited.append(name)
    assert audited, 'No real drive in source report'
    report['status'] = 'failed' if report['failures'] else 'passed'
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x') as stream:
        stream.write(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False)+'\n')
    assert source.read_bytes() == original_bytes
    print(json.dumps({'nativeDriveAudit':'passed','cases':audited,
                      'remainingOriginalFailures':report['failures'],'output':str(output)},ensure_ascii=False))

if __name__ == '__main__':
    main()
