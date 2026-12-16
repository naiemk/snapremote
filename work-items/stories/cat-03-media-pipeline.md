# CAT-03: Media pipeline

Status: todo · Milestone: M1 · Epic: [CAT](../epics/e04-cat.md)

As the catalog manager, I upload photos and get clean, consistent product images.

## Acceptance criteria

- Presigned upload to minio; imgproxy signed URLs with srcset (AVIF/WebP).
- Normalise: background removal, square pad, standard sizes; alt text EN/FA.
- Bulk upload matched by SKU or filename.

## Decisions

None yet.

## Tasks

To be broken down before the milestone starts.

## Tests

- Integration: upload → normalised variants exist.
