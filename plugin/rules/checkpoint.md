GPK routing checkpoint:
- **Route:** Apply the loaded GPK entry routing policy—honor explicit Skills, keep active work for refinements/status, re-route on changed outcomes, and leave non-GPK chat in the host loop.
- **Load & Bound:** Load the selected Skill before execution and obey its implemented capability and grant limits (fall back to explicit `gpk` if the policy was not loaded).
