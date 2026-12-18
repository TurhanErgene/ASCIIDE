// Our environment variables: ASCIIDE, ASCIIDE_SHELL ... The project was called
// ASE before, so the old names (ASE, ASE_SHELL ...) still count.
export function env(suffix) {
  return process.env[`ASCIIDE${suffix}`] ?? process.env[`ASE${suffix}`];
}
