import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:4325';
const IDS_PATH = __ENV.IDS_PATH;

if (!IDS_PATH) {
  throw new Error('IDS_PATH environment variable is required');
}

const JOB_IDS = JSON.parse(open(IDS_PATH));
if (!Array.isArray(JOB_IDS) || JOB_IDS.length === 0) {
  throw new Error(`IDS_PATH did not contain a non-empty JSON array: ${IDS_PATH}`);
}

const PARAMS = {
  headers: {
    'Content-Type': 'application/json',
  },
};

const PAYLOAD_SAVED = JSON.stringify({ triageStatus: 'Saved' });
const PAYLOAD_TODO = JSON.stringify({ triageStatus: 'Todo' });

export const options = {
  vus: Number(__ENV.VUS || 4),
  duration: __ENV.DURATION || '10s',
};

export default function () {
  const idx = (__VU * 1000 + __ITER) % JOB_IDS.length;
  const id = JOB_IDS[idx];
  const body = __ITER % 2 === 0 ? PAYLOAD_SAVED : PAYLOAD_TODO;
  const res = http.patch(`${BASE_URL}/api/jobs/${id}/triage`, body, PARAMS);
  check(res, {
    'status is 200': (r) => r.status === 200,
  });
}
