import http from 'k6/http';
import { check } from 'k6';

const BASE_URL: string = __ENV.BASE_URL || 'http://127.0.0.1:4325';
const IDS_PATH: string | undefined = __ENV.IDS_PATH;

if (!IDS_PATH) {
  throw new Error('IDS_PATH environment variable is required');
}

const JOB_IDS: unknown = JSON.parse(open(IDS_PATH));
if (!Array.isArray(JOB_IDS) || JOB_IDS.length === 0) {
  throw new Error(`IDS_PATH did not contain a non-empty JSON array: ${IDS_PATH}`);
}

const PARAMS = {
  headers: {
    'Content-Type': 'application/json',
  },
};

const PAYLOAD_SAVED: string = JSON.stringify({ triageStatus: 'Saved' });
const PAYLOAD_TODO: string = JSON.stringify({ triageStatus: 'Todo' });

export const options = {
  vus: Number(__ENV.VUS || 4),
  duration: __ENV.DURATION || '10s',
};

export default function (): void {
  const idx = (__VU * 1000 + __ITER) % (JOB_IDS as string[]).length;
  const id = (JOB_IDS as string[])[idx];
  const body = __ITER % 2 === 0 ? PAYLOAD_SAVED : PAYLOAD_TODO;
  const res = http.patch(`${BASE_URL}/api/jobs/${id}/triage`, body, PARAMS);
  check(res, {
    'status is 200': (r) => r.status === 200,
  });
}
