import { BadRequestException } from '@nestjs/common';

/**
 * "You still have a session open from an earlier day."
 *
 * A typed error rather than a bare BadRequestException because the client has
 * to do something specific with it: the mobile app and the web clock widget
 * both need to offer "clock out from that day" instead of showing a red toast
 * the user can only stare at. Matching on a message string would break the
 * first time somebody rewords it, so the payload carries a stable `code` and
 * the date the open session belongs to.
 */
export class OpenSessionError extends BadRequestException {
  static readonly CODE = 'OPEN_PREVIOUS_SESSION';

  static forDate(date: Date): OpenSessionError {
    const day = date.toISOString().slice(0, 10);
    return new OpenSessionError({
      statusCode: 400,
      code: OpenSessionError.CODE,
      /** The day whose session is still open, as YYYY-MM-DD. */
      openSessionDate: day,
      message:
        'You have an open clock-in session from the previous shift. '
        + 'Please clock out from the previous shift before starting a new shift.',
      error: 'Bad Request',
    });
  }
}

/**
 * "This belongs to a previous day — tell us why you are closing it now."
 *
 * Also typed, and for the same reason: the client has to respond by opening a
 * prompt and retrying with `reason`, not by showing an error. `openSessionDate`
 * is the day being closed so the prompt can name it.
 */
export class LateClockOutError extends BadRequestException {
  static readonly CODE = 'LATE_CLOCK_OUT_REASON_REQUIRED';

  constructor(date: Date) {
    const day = date.toISOString().slice(0, 10);
    super({
      statusCode: 400,
      code: LateClockOutError.CODE,
      openSessionDate: day,
      message: `You are clocking out for ${day}, a previous day. Please provide a reason.`,
      error: 'Bad Request',
    });
  }
}

/**
 * A General Shift clock-in or clock-out outside the office radius (B3).
 *
 * Not a refusal: the client shows a reason box (with an optional attachment)
 * and sends the same request again with `outsideReason`, which is accepted and
 * left for an administrator to review.
 */
export class OutsideOfficeError extends BadRequestException {
  static readonly CODE = 'OUTSIDE_OFFICE_REASON_REQUIRED';

  /**
   * `photoRequired` (14 Dec 2026): a live camera photo is needed as well as a
   * reason. Only sent to clients that can take one (see `photoCapable`).
   */
  constructor(direction: 'in' | 'out', branchName: string, distanceKm: number | null, radiusM: number, photoRequired = false) {
    const where = distanceKm == null
      ? 'Your location could not be read'
      : `You're ${distanceKm.toFixed(2)} km from ${branchName}`;
    super({
      statusCode: 400,
      code: OutsideOfficeError.CODE,
      direction,
      distanceKm,
      radiusM,
      branchName,
      photoRequired,
      message: `${where}, outside the ${radiusM} m office radius. `
        + (photoRequired
          ? `Give a reason and take a photo to clock ${direction} — an administrator will review it.`
          : `Give a reason to clock ${direction} — an administrator will review it.`),
      error: 'Bad Request',
    });
  }
}

/**
 * An approved field visit clocked in from outside the site radius (16 Nov
 * 2026). No longer a flat refusal: with a reason AND a photo the clock-in is
 * saved and waits on the Super Admin, like an out-of-office clock. Same code
 * as OutsideOfficeError so every client already opens its reason dialog; the
 * `fieldVisit` / `photoRequired` flags tell newer clients to insist on a photo.
 */
export class OutsideVisitError extends BadRequestException {
  constructor(requestNumber: string, location: string, distance: string, radiusM: number, missing: 'reason' | 'photo', direction: 'in' | 'out' = 'in') {
    super({
      statusCode: 400,
      code: OutsideOfficeError.CODE,
      direction,
      fieldVisit: true,
      photoRequired: true,
      radiusM,
      branchName: location,
      message: missing === 'photo'
        ? `A photo is required to clock ${direction} away from the field visit site (${requestNumber}). You are ${distance} from ${location}.`
        : `You are ${distance} from ${location} (${requestNumber}), outside the ${radiusM} m site radius. `
          + (direction === 'in'
            ? 'Take a photo and describe the issue — the Super Admin reviews it, and you are marked clocked in once approved.'
            : 'Take a photo and describe why you are clocking out away from the site — the Super Admin reviews it.'),
      error: 'Bad Request',
    });
  }
}
