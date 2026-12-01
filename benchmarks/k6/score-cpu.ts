import http from 'k6/http';
import { check } from 'k6';

const BASE_URL: string = __ENV.BASE_URL || 'http://127.0.0.1:4325';
const PAYLOAD_PATH: string | undefined = __ENV.PAYLOAD_PATH;

if (!PAYLOAD_PATH) {
  throw new Error('PAYLOAD_PATH environment variable is required');
}

const PAYLOAD: string = open(PAYLOAD_PATH);
const PARAMS = {
  headers: {
    'Content-Type': 'application/json',
  },
};

export const options = {
  vus: Number(__ENV.VUS || 10),
  duration: __ENV.DURATION || '10s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
  },
};

export default function (): void {
  const res = http.post(`${BASE_URL}/api/jobs/score`, PAYLOAD, PARAMS);
  check(res, {
    'status is 200': (r) => r.status === 200,
  });
}
