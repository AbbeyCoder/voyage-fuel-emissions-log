# Contributing

Small, honest contributions are welcome: a bug report with the CSV row that
triggered it, a correction to a figure with its source, a clearer sentence.

Ground rules, because this repository asks to be trusted:

- **Data corrections need a source.** If a number here is wrong, show the
  register, version or page that says otherwise. Derived CSVs are regenerated
  by `scripts/build_real_data.py`, never edited by hand.
- **Real data only.** Every figure keeps its source, attribution and limits
  attached; nothing enters this repository without provenance.
- **Keep it dependency-free.** The page must keep working opened from disk,
  with no CDN, no tracking and no build step.
- Run `npm test` and `python3 scripts/validate_data.py` before opening a
  pull request; CI runs both.
