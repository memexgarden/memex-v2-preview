# Upload files

Real public files for the upload tests. `../scripts/upload-files.mjs` copies
them to `.cache/e2e-round/files/`, where the tests read them. The tests also
upload this file, because the app must refuse a Markdown file.

| File                       | Source on Wikimedia Commons, all in the public domain                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `earth-apollo17-500px.jpg` | [The Earth seen from Apollo 17](https://commons.wikimedia.org/wiki/File:The_Earth_seen_from_Apollo_17.jpg), 500 px wide |
| `sun-in-x-ray.png`         | [Sun in X-Ray](https://commons.wikimedia.org/wiki/File:Sun_in_X-Ray.png)                                                |
| `sun-in-x-ray.webp`        | The same image, converted with `cwebp -q 80`                                                                            |
| `map-of-nasa-railroad.gif` | [Map of NASA Railroad](https://commons.wikimedia.org/wiki/File:Map_of_NASA_Railroad.gif)                                |
| `kristall-diagram.svg`     | [Kristall Diagram](https://commons.wikimedia.org/wiki/File:Kristall_Diagram.svg)                                        |

The paper "Attention Is All You Need" is not here, because its license does not
let others publish copies. The script downloads it from
[arXiv](https://arxiv.org/abs/1706.03762v7) and checks its SHA-256.
