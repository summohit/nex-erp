import { AttendanceService } from './attendance.service';

/**
 * 23 Dec 2026: Amit Kumar worked Sunday 6 Dec on approved field visit
 * FVR/1226/08 and got no comp-off. Approving the visit had written an on-site
 * roster row (isDayOff false) for the day, and the comp-off check read that
 * row as "working day". The visit's own row must not decide the rest day.
 */
describe('comp-off for a field visit on a day off', () => {
  const SUNDAY = new Date('2026-12-06T00:00:00Z');
  const MONDAY = new Date('2026-12-07T00:00:00Z');

  function make(date: Date, rosterRow: any, visit = true, weekRows: any[] = []) {
    const attendance = {
      id: 500, employeeId: 10, date, clockIn: new Date(), clockOut: new Date(), clockOutApproval: null, compOffCredit: null,
      employee: { companyId: 1, weeklyOffs: null, shift: { workingDays: 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday' }, branch: { weeklyOffs: '0' } },
    };
    const tx: any = {
      compOffCredit: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
      leaveBalance: { upsert: jest.fn() },
    };
    const prisma: any = {
      attendance: { findUnique: jest.fn().mockResolvedValue(attendance) },
      shiftRosterEntry: { findUnique: jest.fn().mockResolvedValue(rosterRow), findMany: jest.fn().mockResolvedValue(weekRows) },
      fieldVisitAttendance: { findFirst: jest.fn().mockResolvedValue(visit ? { id: 1 } : null) },
      holiday: { findFirst: jest.fn().mockResolvedValue(null) },
      leaveType: { findFirst: jest.fn().mockResolvedValue({ id: 9, isCompOff: true }), update: jest.fn(), create: jest.fn() },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
    };
    const service = new AttendanceService(prisma, {} as any, {} as any, {} as any);
    jest.spyOn(service, 'isHoliday').mockResolvedValue(false);
    return { service, tx };
  }
  const grant = (s: AttendanceService) => (s as any).grantCompOffIfEligible(500);
  const visitRow = { isDayOff: false, onsiteApprovalStatus: 'NONE', note: 'Field visit FVR/1226/08' };

  it('credits a Sunday the visit rostered on site', async () => {
    const { service, tx } = make(SUNDAY, visitRow);
    await grant(service);
    expect(tx.compOffCredit.create).toHaveBeenCalled();
    expect(tx.leaveBalance.upsert).toHaveBeenCalled();
  });

  it('gives nothing for a normal working day on a visit', async () => {
    const { service, tx } = make(MONDAY, visitRow);
    await grant(service);
    expect(tx.compOffCredit.create).not.toHaveBeenCalled();
  });

  it('gives nothing for a day off without an approved visit', async () => {
    const { service, tx } = make(SUNDAY, null, false);
    await grant(service);
    expect(tx.compOffCredit.create).not.toHaveBeenCalled();
  });

  // 23 Dec 2026: a weekly off the roster put someone on to work earns 1 day,
  // unless the roster gave them another day off that Mon–Sun week.
  describe('rostered to work a weekly off', () => {
    const rostered = { isDayOff: false, onsiteApprovalStatus: 'NONE', note: null };

    it('earns 1 day without a field visit', async () => {
      const { service, tx } = make(SUNDAY, rostered, false);
      await grant(service);
      expect(tx.compOffCredit.create.mock.calls[0][0].data).toMatchObject({ reason: 'WEEK_OFF' });
    });

    it('earns nothing when the roster swapped in another day off that week', async () => {
      // Tue 1 Dec rostered off, in the week of Sun 6 Dec (Mon 30 Nov – Sun 6 Dec).
      const { service, tx } = make(SUNDAY, rostered, false, [{ date: new Date('2026-12-01T00:00:00Z') }]);
      await grant(service);
      expect(tx.compOffCredit.create).not.toHaveBeenCalled();
    });

    it('ignores a day off that is itself a weekly off', async () => {
      // A roster day-off row on the previous Sunday is outside the week; one on
      // the same Sunday would not exist. A row on a weekly off is no swap.
      const { service, tx } = make(SUNDAY, rostered, false, [{ date: SUNDAY }]);
      await grant(service);
      expect(tx.compOffCredit.create).toHaveBeenCalled();
    });

    it('earns nothing for a rostered normal working day', async () => {
      const { service, tx } = make(MONDAY, rostered, false);
      await grant(service);
      expect(tx.compOffCredit.create).not.toHaveBeenCalled();
    });

    it('earns nothing while an on-site request is still pending', async () => {
      const { service, tx } = make(SUNDAY, { ...rostered, onsiteApprovalStatus: 'PENDING' }, false);
      await grant(service);
      expect(tx.compOffCredit.create).not.toHaveBeenCalled();
    });
  });
});
