# Virtual-clock capture boundary experiment

Investigation only. The baseline capture, classification, liveness rules, comparison,
strict self-check and existing tests are unchanged. Only captures that opt into visual
channels start a Chromium virtual clock, after the existing asynchronous settling.
The page evaluation method is never replaced.

The fixed virtual grant is 16 milliseconds. A frame preparation requests one animation
frame, grants two fixed budgets (32 milliseconds total), and checks the frame promise
through the protocol without awaiting it in the paused page. Preparation occurs before
the motion read, resting read and each forced-state read. Marker placement is followed
by one fixed grant. A channel proof and its following snapshot have no intervening
clock grant. No clock budget is adjusted in response to a measurement.

The resting image is read through Page.captureScreenshot while the clock remains paused,
after expanded geometry is measured. Its bytes are kept only in the page controller
until the first surface screenshot consumes them. Later screenshots use another aligned
raw protocol read; Playwright screenshots are not used while the clock is paused.
There are no new persisted map fields.

After capture a page-lifetime pump grants 16 milliseconds at real-time-paced intervals.
It stops at the next capture and on page or context close. Virtual time cannot be
returned to real time; after the first capture, preparation for a later capture therefore
also encounters this permanent virtual clock. Network ordering, media, wall-clock skew,
frame APIs and subsequent settling are experimental risks, not assumed equivalent.
Clock or frame-protocol errors throw; they never return a silently certified fallback.

The predeclared campaign stops at its first decisive falsifier. The experiment does not
change default output on a page where visual channels have never been enabled, and does
not change the evidence rules to excuse an incomplete capture.
