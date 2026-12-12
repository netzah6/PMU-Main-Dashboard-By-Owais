/* The engine version every funnel page loads. Bump it HERE (and var ENGINE_V
   inside public/onebox.js) whenever the engine changes: the Freeze button
   saves the file under this number and checks the two agree. */
export const ONEBOX_ENGINE_V = 138;

export const liveEngineSrc = `/onebox.js?v=${ONEBOX_ENGINE_V}`;

/* A frozen funnel loads its saved copy (src/app/onebox-frozen). */
export const frozenEngineSrc = (version: number) => `/onebox-frozen/v${version}.js`;

/* "Next available times" test (side C, engine v135): the page went back to
   the calendar for everyone on 12/07/2026 (PR #1561) and the owner dropped
   the test on 12/08. The Funnels tab lists it under Ended and counts its
   leads up to this moment only. */
export const SOON_TEST_ENDED = "2026-12-07T20:52:00Z";
