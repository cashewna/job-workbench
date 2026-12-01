import http from 'k6/http';
import { check } from 'k6';

const BASE_URL: string = __ENV.BASE_URL || 'http://127.0.0.1:4325';
const QUERY: string = __ENV.QUERY || 'sector=Tech&sort=rating&limit=50';

export const options = {
  vus: Number(__ENV.VUS || 10),
  duration: __ENV.DURATION || '10s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
  },
};

export default function (): void {
  const res = http.get(`${BASE_URL}/api/jobs?${QUERY}`);
  check(res, {
    'status is 200': (r) => r.status === 200,
  });
}
