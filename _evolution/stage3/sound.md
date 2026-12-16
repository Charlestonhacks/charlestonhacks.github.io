**Experimental fixture only. Do not publish or merge this patch.**

A person navigating by button name should be able to identify Sound
before pressing Space. At 360 and 1280 pixels, Chromium exposed off,
on, off while the pressed state also changed. This is a synthetic test.
No member preferences or real behavior were collected.

The experimental aria-label="Sound" hides the visible button text
off/on from the accessible name. A spoken command using the visible
word may fail. Passing the keyboard probe does not resolve this risk.

Hold the edit. Evaluate a visible Sound button with the same accessible
name, aria-pressed for state and a separate visible on/off indicator.
This requires separate authority and testing with speech control and
screen readers after the overlapping work settles. Keep the current
control available in the meantime. No member preference is inferred.
