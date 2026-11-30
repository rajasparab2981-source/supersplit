# Third-party notices

SplitPro includes data derived from the third-party sources below. Each section says what in this repository
comes from the source and reproduces the notice its licence requires.

## Unicode CLDR (Unicode Common Locale Data Repository)

- Source: <https://github.com/unicode-org/cldr-json>, tag `49.0.0` (CLDR 49), packages `cldr-core`,
  `cldr-localenames-full` and `cldr-numbers-full`.
- Licence: Unicode License v3 (SPDX `Unicode-3.0`), <https://www.unicode.org/license.txt>.
- What derives from it in this repository:
  - `supabase/data/travel/currencies.csv`: currency codes, English names, minor units and symbols.
  - `supabase/data/travel/countries.csv`: territory codes, English names, each territory's current currency and its
    continent. The `secondary_currency_code` and `visa_link_policy` columns are SplitPro's own and are not CLDR data.
  - The rows these files load into the `currencies` and `travel_countries` database tables.
  - `scripts/travel/build-reference-data.mjs` downloads the CLDR files and writes the two CSVs. It contains no CLDR
    data itself. See `supabase/data/travel/README.md`.
- The CSVs are a modified selection of the CLDR data (filtered, reshaped and joined), not the original files.

The notice below is the `LICENSE` file shipped in each of the three packages at that tag, reproduced in full.

```text
COPYRIGHT AND PERMISSION NOTICE

Copyright © 2001–2026 Unicode, Inc.

Unicode Technical Standard #35, Unicode Locale Data Markup Language
(LDML) made available in this repository is protected by copyright, and
permission must be obtained from Unicode, Inc. prior to any
reproduction, modification, or other use not permitted by the Unicode
Terms of Use <https://www.unicode.org/copyright.html>. Specifically, you
may make copies of this publication and may annotate and translate it
solely for personal or internal business purposes and not for public
distribution, provided that any such permitted copies and modifications
fully reproduce all copyright and other legal notices contained in the
original. You may not make copies of or modifications to this
publication for public distribution, or incorporate it in whole or in
part into any product or publication without the express written
permission of Unicode. Notwithstanding the foregoing, you may within
this repository provide comments and propose changes to this standard
and may make copies/forks solely for such purposes provided that you
reproduce this copyright notice and these terms of use in any such
copy/fork.

All other content in this repo is released under UNICODE LICENSE V3

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.

SPDX-License-Identifier: Unicode-3.0
```

## python-holidays

- Source: <https://github.com/vacanza/holidays>, PyPI package `holidays`, version `0.109` (released 2026-11-17).
- Licence: MIT (SPDX `MIT`).
- What derives from it in this repository:
  - `supabase/data/travel/holidays.csv`: public holiday dates and English names for fifteen countries, from
    2026-12-01 to 2028-12-31, as the library computes them. The `tentative` column is derived from the library's
    "estimated" label; `source_slug` is SplitPro's own.
  - The rows this file loads into the database.
  - `scripts/travel/build-holidays.mjs` runs the library (inside Pyodide, in a throwaway folder outside the
    repository) and writes the CSV. It contains no code and no data from the library. The library itself is not
    included in this repository or in the app. See `supabase/data/travel/README.md`.
- The CSV is a modified selection of the library's output (filtered by country, category and date, and reshaped).

The notice below is the `LICENSE` file shipped in the `holidays-0.109` wheel, reproduced in full. The
`CONTRIBUTORS` file it refers to is in the same package and at the source address above.

```text
Copyright (c) Vacanza Team and individual contributors (see CONTRIBUTORS file)
Copyright (c) dr-prodigy <dr.prodigy.github@gmail.com>, 2017-2023
Copyright (c) ryanss <ryanssdev@icloud.com>, 2014-2017

All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
