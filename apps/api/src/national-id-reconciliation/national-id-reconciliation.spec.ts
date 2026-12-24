import { describe, expect, it } from 'vitest';

import {
  parseReconciliationArguments,
  parseReconciliationInput,
  ReconciliationUsageError,
} from './national-id-reconciliation';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STUDENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('parseReconciliationArguments', () => {
  it('dry-runs by default and applies only with the READY count', () => {
    expect(parseReconciliationArguments(['--tenant-id', TENANT])).toEqual({
      tenantId: TENANT,
      apply: false,
      expectedUpdates: null,
    });
    expect(
      parseReconciliationArguments([
        '--tenant-id',
        TENANT,
        '--apply',
        '--expect-updates',
        '240',
      ]),
    ).toEqual({ tenantId: TENANT, apply: true, expectedUpdates: 240 });
  });

  it.each([
    [[]],
    [['--tenant-id', 'colegio']],
    [['--tenant-id', TENANT, '--apply']],
    [['--tenant-id', TENANT, '--expect-updates', '3']],
    [['--tenant-id', TENANT, '--apply', '--expect-updates', '-1']],
    [['--tenant-id', TENANT, '--file', 'rows.tsv']],
  ])('rejects %j', (args) => {
    expect(() => parseReconciliationArguments(args)).toThrow(
      ReconciliationUsageError,
    );
  });
});

describe('parseReconciliationInput', () => {
  it('reads tab-separated rows and reports malformed lines without values', () => {
    const parsed = parseReconciliationInput(
      [
        `${STUDENT.toUpperCase()}\tlegacy-1\t11.111.111-1`,
        '',
        `${STUDENT}\t\t22222222-2`,
        'not-a-uuid\tlegacy\t1-9',
        `${STUDENT}\tlegacy`,
      ].join('\r\n'),
    );
    expect(parsed.rows).toEqual([
      {
        line: 1,
        academicStudentId: STUDENT,
        legacyIntegrationId: 'legacy-1',
        rawRun: '11.111.111-1',
      },
      {
        line: 3,
        academicStudentId: STUDENT,
        legacyIntegrationId: null,
        rawRun: '22222222-2',
      },
    ]);
    expect(parsed.malformedLines).toEqual([4, 5]);
  });
});
