## [0.12.2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.12.1...substitute-v0.12.2) (2026-12-16)

### Bug Fixes

* **desktop:** keep output and workspace saves responsive during canvas image imports ([022a6ea](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/022a6eadc063165a1dd0bed4493efbfc0ca2c24a))

## [0.12.1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.12.0...substitute-v0.12.1) (2026-12-14)

### Bug Fixes

* **release:** bundle the verified SugarCubes version in desktop updates ([0807c63](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0807c63851fac571d118ca45a7929ffbd10b6989))

## [0.12.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.11.1...substitute-v0.12.0) (2026-12-13)

### Features

* **canvas:** choose the canvas device in Settings, and record how long a zoom stays soft ([c546535](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c54653509d8f3156aa7d6ac12a5b154c260d27c3))
* **diagnostics:** record why a running application failed when it fails, and what became of each workspace save offered to the canvas ([5e1f2d4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5e1f2d43c9eebcae5aedea36cf86bf80e9061545))
* **launch:** one drive-root junction serves the browser profile and crash reporting of a deep installation ([bd97701](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bd977019169c7f2d7c56d26772328a70cb9f9cfc))
* **launch:** the app runs from an installation path longer than 260 characters ([7c5d7a2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7c5d7a263af1070d76207f0b893f489cb1a488f9))
* **recovery:** reload the frontend and restart an exclusively owned backend ([cea51e2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cea51e21ecdccd16c94d0b1ae7e59ef5a8b13df8))
* **reports:** a background crash nothing was left to report is reported at the next start ([fe35843](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fe358436f83abb4acdd656662111ae5c2994c60c))
* **reports:** a crash the last run left behind is reported over the window at the next start ([dd200f1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dd200f179a1bc15cb5aadd7141c960e4d93f08de))
* **reports:** a failure or panic of the running application is named in its report ([c29ac94](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c29ac9435892e8bff549a499adb61392ff948f77))
* **reports:** a window crash report shows every thread's call stack ([606777c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/606777cc41b66b3d236a0d07fb177a29d655f45d))
* **reports:** the report says in plain words what happened ([4b118b4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4b118b4b11cbae8ed733a5d4f6dea1b084a9bfdb))
* **workspace:** receive installed Python projects and restore their live tabs ([0a8d723](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0a8d72373897812ee779c4307185c17be32331c1))

### Bug Fixes

* **bridge:** share message admission and retain pending announcements ([e883731](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e8837314f0fc8fb21d9a9391e22e37a337bd0a8c))
* **canvas:** a page that asks for the canvas device before the window is revealed is answered ([747b1b9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/747b1b94247de041ce7e03cd48c4f9fc284718e0))
* **canvas:** admit native previews in workflow occurrence order ([aad09d9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/aad09d934e8beaba1f38f09301fbfa7562afa530))
* **canvas:** apply the same original checks to selection and workflow replay ([6d25f3c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6d25f3c045489ef98b6397fcc78b9f3bc67908e9))
* **canvas:** keep ordered previews and fit scene grids ([741542c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/741542c716390769a282e953c98588fe1af4f2b2))
* **canvas:** preserve exact pixel rounding on retained GPU resamples ([719902d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/719902d0e222f042eb727a7b3818d6074b29cc87))
* **canvas:** share navigation bounds and restore linked inspection cameras ([d599056](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d599056b3e5b636c32b833a25e4d51a3a8924643))
* **canvas:** the chosen canvas device reaches the host before the canvas is used ([e842f1c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e842f1c50dd7dbeba7a2e4a1d1ebad766c4fd911))
* **canvas:** the refinement record counts only detail prepared for the settled camera ([e732f2d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e732f2d4b3392f3309c63fcefdff25da9e948141))
* **canvas:** the rows a slow detail frame has left are prepared at once ([66dc000](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/66dc00042d65418d78192cc435f9876b244e3249))
* **desktop:** a page reload no longer logs a pointer-input warning ([32d641f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/32d641fdd12593f7279f2a24d26ec0125ee42b61))
* **diagnostics:** bind backend incidents to the running installation ([d3100a4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d3100a4ba16320b64188328152c81df96e7d9e36))
* **integration:** compose P3 bridge and retained output changes ([887ab69](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/887ab69c779fe831c2b61d6a8f1e30144531432c))
* **lifecycle:** a crash after the window was closed is reported instead of dropped ([fa27f47](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fa27f470f14bf3f9269b15067736d3ba5553caa7))
* **lifecycle:** a failure that ends the running application is never taken as a deliberate close ([92f7a47](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/92f7a478ef7165cbf1a6e5b3620fb1ca92bee3ad))
* **lifecycle:** a panic of the coordinator is reported instead of ending the application silently ([e1bc629](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e1bc629a0bf799136ceaf5f83753fedce38343dc))
* **lifecycle:** require ordinary close before ending a forwarded conflict ([c89119e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c89119ed406b041a63e9c60a6926da0c10dca2dc))
* **recovery:** preserve close causes and retain a managed backend incident ([b7f6a4d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b7f6a4dc76b65604f4a03ca99348b305f822008d))
* **release-notes:** align selection and installed identity across desktop and web ([4389254](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4389254dd18f94347812934db5fac18e3aa8b8dd))
* **release:** link desktop release notes and help to the production repository ([dd6ed6b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dd6ed6bd5379cb05155ca9d1bf057760e51594ff))
* **reload:** a page message for a page being replaced is dropped instead of closing the app ([204bb1e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/204bb1e40b0b869089db39d3b7b24ec8e39be0c3))
* **reload:** a reload asked for while the page loads follows its reveal instead of failing the start ([e2385c3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e2385c397daf4d1d6fb1e59d6f6a0df4c99e98b7))
* **reload:** retiring a readiness probe needs only its close, never a new attempt's memory ([0d6c7ee](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0d6c7eec4097cfc57f3e86160894934269e8584b))
* **reports:** a background crash reported at the next start names the version and Windows it ran on ([ea5f401](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ea5f40109e23beeacfffde2ea14a0a4f83074741))
* **reports:** a coordinator crash its helper already showed keeps its dump and stacks ([893056e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/893056e2fe4b7bfff902084e7cb8459fd6afb6b1))
* **reports:** a coordinator ended for not responding is reported with its call stacks ([bca06cf](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bca06cfd6228c2135477c655ee35f1528cbb4580))
* **reports:** a coordinator that crashes, panics or stops responding is reported once it is gone ([ef6de80](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ef6de8024a49afedcc73d7d18298caf71824ce29))
* **reports:** a coordinator that panics is reported with its panic message, call stack and log ([6dd91ec](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6dd91ec2f44f351a5df097f87aafb8b05e8b44a7))
* **reports:** a crash report says what happened and carries what is needed to fix it ([2be124a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2be124a5a4d76406cf9f8401657a7eeffde8e0a5))
* **reports:** a fail-fast crash is captured whatever error mode the app was started with ([38c0214](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/38c0214a22781ab4f5466eb9eb212c15dd7c0e4d))
* **reports:** a fail-fast crash leaves a dump and its full report ([53b6b6c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/53b6b6c81cc2f677443d5a67999b4ced32b7667d))
* **reports:** a fail-fast crash of a deep installation leaves a dump and its full report ([0bf9d42](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0bf9d421e17e2dc092d7ec388679881f7b73f0ae))
* **reports:** a failure report shows each cause once ([980fd3a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/980fd3abfa6d29d759fbdccb0686f0002ceb5048))
* **reports:** a launch never fails reading an earlier run's crash capture ([bc43130](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bc431305d76c4f6a6858f5fbf150b2a63edf6bfc))
* **reports:** a native crash is reported as a crash, with its documented status code ([06b45a8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/06b45a8ffec097d41cffa90878c6246471617a71))
* **reports:** a start that failed before its window appeared is reported as a failed start ([d2a5178](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d2a517852204d5f3bfca2f38760adc3882f61b79))
* **reports:** an exported memory snapshot no longer carries the person's environment, names or passwords ([0b21166](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0b21166071f051829ca0200cba11dc5edd984824))
* **reports:** failure reports name what actually failed and keep the whole cause chain ([acf3f78](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/acf3f781511589df2564d441ed6b24970acf5251))
* **reports:** preserve update and host exit causes across diagnostic surfaces ([17d90e7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/17d90e7f2c63a46360b39f30a49f2242a61df24d))
* **reports:** re-export the report window only where Windows code opens it ([9605b19](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9605b1996a7589a4aa8bbc83d38da0c481ef8f27))
* **reports:** reading a crash dump's thread stacks no longer ends the application ([328c1bc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/328c1bc2cf38e0957336bf41d11e79a21cc438a5))
* **reports:** report dialogs drop their caption and a splash that cannot retire says why ([2b3e0df](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2b3e0df7415fbe14e64419ac504099641e63519a))
* **reports:** reports name the root cause, read cleanly and fit a GitHub issue ([b39c4af](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b39c4af37b1f48dca001e6d3b41eaa1ad8c273de))
* **reports:** SugarSubstitute keeps opening its window after many launches ([d34ddef](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d34ddef5e6b6bbd8bfb98a44950b2389d80bd2be))
* **reports:** the custody helper keeps how its coordinator ended through its retirement ([8f5a448](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8f5a448f3c1e853e052f5f279d637f15562e70a9))
* **reports:** the custody helper waits for its coordinator's exit before it settles ([c032b63](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c032b63cc8b5914ff542395eadfb0b13ab02b970))
* **reports:** the watchdog helper and the launcher report failures in the person's language ([c6fd3e2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c6fd3e2da97544b600c3b90190ed607e93e68959))
* **session:** a workspace save the page superseded while it waited for the canvas is dropped ([7e4e876](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7e4e876dc89de5fb3ebc0f76d28681312ee98832))
* **setup:** enforce generation ownership and qualify sealed release inputs ([71d33e9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/71d33e94353837b80ad37cba354b1981bd823432))
* **setup:** setup attaches a ComfyUI folder whose path is longer than 260 characters ([fb194d2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fb194d2cab56fc01e5a4738428582522ee3290ba))
* **shutdown:** a copy that waited for the previous one to close never hangs when it closes ([2dc4f1a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2dc4f1a34dc49db389bc0960ecc278080bf82a56))
* **shutdown:** a slow disk no longer makes closing fail ([a8134e1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a8134e108ce933070e80fe94f4051a49137c6adf))
* **shutdown:** a window handed to the custody helper no longer holds the close open ([e43d7f6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e43d7f66aceb282e5fa5dfeca83983ef17a839d1))
* **shutdown:** a window handed to the custody helper no longer waits on its profile write ([84f3f44](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/84f3f44e9d4af11c41b9dcc265ec8614a829e92e))
* **shutdown:** a window still exiting when the app closes no longer fails the close ([5b59ddc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5b59ddca324d8b9de7c4577b9efdba589c5c1d90))
* **shutdown:** a window that finished closing but never exits is still ended on time ([fbc1f2e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fbc1f2e16c692d4efaf768fc5c440002d8dc4cb3))
* **shutdown:** an update check that fails as the window closes no longer fails the close ([fc2fc66](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fc2fc6609cf8abde9670fd37a7e6f07329796cf2))
* **shutdown:** closing never kills the custody helper after it has finished ([f979074](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f979074d6c5b2e8391add0f157d1b88cfef13fcc))
* **shutdown:** opening the app again right after closing it waits instead of failing ([489af6d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/489af6db834318b6d7ffb8eed5d544bb565c0025))
* **startup:** a browser that cannot be started shows its failure instead of a failed cleanup ([b9494ae](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b9494ae3bfd149925209c3c9a6c7155f4e982a66))
* **startup:** a browser that dies while a reloaded page loads no longer restarts ComfyUI ([73a6612](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/73a6612ed4656e69f80aa10d4675ef6cf1f6e497))
* **startup:** a browser that dies while the page loads no longer stalls its window's retirement ([9f1867f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9f1867f209d63f051c6f1446e654b186e5fdb421))
* **startup:** a browser that dies while the page loads retires its closed webview ([e592881](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e59288139c120dd4d5f90817723ad298d4e287a0))
* **startup:** a cleanup failure with no window left ends the app instead of running on unseen ([3b9be69](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3b9be69d30fbe12814aae7908441064f981a7922))
* **startup:** a failed readiness check is logged with its cause ([3cf1cff](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3cf1cff3e00abc0b4b82dddcb29ea2888e8cae22))
* **startup:** a long session of page reloads no longer runs out of browser process slots ([a446f0f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a446f0f367ba0f6c99ce480e1c89d82dcca3bce9))
* **startup:** a main browser that cannot be created ends startup with a failure ([9d1d74f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9d1d74ff8bb1a05af07d2cfaad54193062e01ff5))
* **startup:** a page reload waits for memory in use instead of ending the app ([a5d8161](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a5d8161d07ca52b800c9f5d2c53dc5a5d5ebd07b))
* **startup:** a reload whose browser died retires its window and can start again ([788edae](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/788edaee511aeb918f736b55e9641dc9503b3c1a))
* **startup:** a splash that never finishes closing is named with the step it waits on ([42ab3a6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/42ab3a6863a9d3873c71c1a5623e4aa79f8415fd))
* **startup:** a start retried after its page's browser died no longer ends the app ([19f5984](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/19f5984e81c8e04916238a1143914d5fd1b24c95))
* **startup:** a start retried after the window was shown brings back its splash instead of waiting without one ([62e2e87](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/62e2e87477d366410c9189dfa2dc2ce19f4abd9b))
* **startup:** ComfyUI keeps serving when a browser connection resets while it starts ([49b30c2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/49b30c2b0fa9b585d35031922aa16c884cdabc13))
* **startup:** start on a ComfyUI frontend of any size ([a4d4976](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a4d49760d3f086a65d08e15c968bf64209b4a451))
* **startup:** start on ComfyUI frontends that serve more than 64 MiB with SugarCubes ([d43d202](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d43d202cb2725b3536a1951bb1f20cc1ce51b472))
* **storage:** junctions and links are followed everywhere instead of refused ([8e69e5d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8e69e5d40c93a83c5dc4b2f56f2c4fdd688957cb))
* **updates:** keep beta installs on the published release repository ([f59d4b0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f59d4b0538120ede1f20d5ac1400601d36f44a81))
* **workspace:** recover workflows and input state consistently ([00c65de](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/00c65dec4c8c89fe19f4a2c8a09df2465a05ada2))

### Performance Improvements

* **canvas:** a slow software detail frame shows its finished rows while the rest is prepared ([052d233](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/052d23343966b78830e3b948e10523774616d0d1))
* **canvas:** a software canvas resamples a row of detail tiles side by side ([02dbcd9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/02dbcd9eb94efbc32d522e52c978789518e5564a))
* **canvas:** reuse verified originals across bounded session loads ([d1b19f2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d1b19f26767db7e13bf8279fc8db42209f24a7c6))
* **canvas:** share memory grants and retain eligible workflow views ([34c5bcd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/34c5bcd45e1f2407dea0d28fcfb455abfdfbf267))
* **startup:** each readiness check qualifies its backend connection once ([e7ae132](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e7ae132295cae724e6f3c5eca34cd0bd19cc72ed))

## [0.11.1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.11.0...substitute-v0.11.1) (2026-11-26)

### Bug Fixes

* **substitute:** build on Linux and macOS again: only the Windows startup loop has the progress wait ([9fb2be3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9fb2be3ee35a6daf91f6b0f88ace6a80d60e053e))
* **substitute:** build on Linux and macOS again: the canvas selection record is compiled only with the native canvas, like its siblings ([f171317](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f171317aa102c544200c3c0ef09065965b242817))
* **substitute:** canvas and GPU timing records fit the diagnostic relay's inline observation again ([95cb45d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/95cb45d9c82f518c92f1a5c37d84583668fbac3b))
* **substitute:** the canvas selection record is compiled with the native canvas on every Windows build, and recorded for review ([ec2dc08](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ec2dc089a1d2bba6c602e4ab284ac4fd2639809d))

## [0.11.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.10.0...substitute-v0.11.0) (2026-11-25)

### Features

* **output-canvas:** the app log records what canvas presentation costs ([15f6dd8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/15f6dd8ad3faa83c69e3a049e61372da0fe10998))
* **output-canvas:** the app log records what the GPU producer and the presenter's fence cost, how much of the surface each frame redrew, and its viewport ([010ca3b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/010ca3bc27525caa9f0a00b52cebaa16b06ea022))
* **resources:** one copy of every shared resource: the app icon is the shared ICO the executables, the orb, About and the GIMP companion use; shared Fluent artwork moves beside it; governance refuses duplicate resource files ([c420998](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c420998aa00617d66a855934e99b929bea4af7ef))
* **shared-ui:** the splash and the page draw shared elements from one record ([26af4b6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/26af4b6d4bfc241bd25720ef5e978e8e9d986d31))

### Bug Fixes

* **canvas:** a camera motion keeps presenting while retired work is dropped ([6abb6ee](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6abb6eea6765d4383a17f7c72d8ac8f266235f74))
* **canvas:** a final chosen while a live preview shows returns from retention ([540b4a1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/540b4a14fda6bbf1458defa46861ed87ca03a6f7))
* **canvas:** a motion record names the session work that held its ticks ([845fdcc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/845fdcc11fee80f6594ea789043b6a06b457936a))
* **canvas:** a motion record names what stopped its frames ([3e25b9a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3e25b9af94d412a12e869825cad869ec5306cf73))
* **canvas:** each camera motion records the frames it presented ([838f692](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/838f6923c7d8cdbaa5655c9682d9b6949c221ebe))
* **canvas:** each live preview frame records how long it waited at each step ([6ad05a5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6ad05a53e1c36fd4f7a92a3a55217ed3c5d145bc))
* **canvas:** each selection records how it got its document and when each tier showed ([9edeb0e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9edeb0ebd10f57359d7e6921b9f03188c6e3be95))
* **canvas:** each zoom logs its wheel gap, chosen duration and why it jumped ([d08b6c9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d08b6c93db1a9bb5af211a0603cb2fc47554e3db))
* **canvas:** every zoom follows one responsive curve, fast wheel input included ([da85296](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/da85296022a499412fa7ca708649454b33a3bbfb))
* **canvas:** live preview frames decode in memory, never through the image cache ([a4ab8de](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a4ab8de825c991e2cbfa9fedb35d815d8437f185))
* **canvas:** zoom records reach the application log ([7aeff57](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7aeff572d7e8cc6def30ad0d6302f14b217c38a7))
* **output-canvas:** one owner keeps preview bytes, so a stage's preview never comes back after its final ([937b26c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/937b26c0533db9432ba880c9525a5456c3f2d541))

### Performance Improvements

* **desktop:** the native loop takes a runnable step at once instead of after a 16 ms poll ([2839f85](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2839f855cb8bf3b2734813f9c18125b0ea1ce01f))
* **output-canvas:** CPU previews refill one retained bitmap, and presentation reports its cost ([a672189](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a6721896582e3a4c1c2dbfde6cc3deada2983b9c))
* **output-canvas:** a CPU frame relative to the retained frame repairs the surface: retained pixels are scrolled and only changed regions are copied and drawn ([a531615](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a531615d80532dc51f38bd52af55d8164c3d0b65))
* **output-canvas:** a shared GPU frame relative to the retained frame repairs the surface: retained pixels are scrolled and only changed regions are copied from the frame's complete texture ([5e689b3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5e689b369e3e73f83b8dce970416aed0b726b8c3))

## [0.10.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.9.0...substitute-v0.10.0) (2026-11-22)

### Features

* **session:** desktop checkpoint version 2 keeps each workflow's masonry scroll ([8503f51](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8503f51930749777c9f088c45d8da9a01ddd0e17))
* **splash:** right-click menu on the Comfy output console ([ddd642a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ddd642af5ad7cfb39c267d3d3299369bb4cc7107))
* **startup:** name a failed start, retry it by itself and ask when retrying cannot help ([9c0a992](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9c0a992a9f03a81e2de8a55a304e7b3d0a269c13))
* **substitute:** wash behind the canvas, earlier drag-out, kept restores and a quieter browser menu ([88d4a1d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/88d4a1dbccab95c902f6ead55d5d6cfbff3682e4))

### Bug Fixes

* **canvas:** keep the last preview when a run stops and never show an older one ([2a2ff95](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2a2ff958d0c7eeac4f90ee1c53f8d51da99f91fe))
* **canvas:** show the newest preview again after a final replaced it ([8197da3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8197da3834551663ebf48f2922487f63683a53c6))
* **desktop:** build on Linux and macOS, where no file dialog places a choice ([c45e2e2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c45e2e2adc3f51ca922313639dceebe4244af9a2))
* **desktop:** survive closed event windows and allow requested clipboard reads ([c685ac3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c685ac3987ae637bf8f84306c139b604b9a8a001))
* **readiness:** stop an attached ComfyUI that keeps refusing, and free a kept failure's body credit ([883a91b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/883a91bf90d27c08aa0ceb318f78e7532f2b071b))
* **splash:** a select-all in the output console no longer closes the app ([051fedc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/051fedcca7a6f03b45cd324f9ce82a8414639bb1))
* **startup:** a start retried any number of times never runs out of room for its causes ([1ab147f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1ab147f5e946fe2860123993259c9d556448fa32))
* **startup:** judge a settled failure's retry with its reason ([e784337](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e7843377948a7d69faf53be327866e0739f076e9))
* **substitute:** a wake failure no longer stalls completions, and the start-up dialog builds only on Windows ([28906b7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/28906b73ff68ff847464f955792920b7fe644730))
* **substitute:** build on Linux and macOS, and test checkpoint writing as version 2 writes it ([a71f36f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a71f36f5c8245bc13ec00e02580e4d4c6e6b5f8c))
* **substitute:** restore and replace a stored version-2 checkpoint ([79ffb8d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/79ffb8dd887b61eaef507be83a0664f9e7964a30))
* **updates:** stay quiet when a background check cannot reach its repository ([1bcd531](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1bcd531024a1d6f18d6fff16b51590aab56f6ea5))

### Performance Improvements

* **substitute:** prepare the drag-out copy when the pointer reaches the output ([f1dbcc5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f1dbcc57dd8d5f07e509ae19fddc65d01839714b))

## [0.9.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.8.0...substitute-v0.9.0) (2026-11-20)

### Features

* **desktop:** show the Windows open and save dialogs for the page, starting where it asks ([4dba90b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4dba90b733a6b1ae2a719cbd6a58c9d21b7ab697))

### Bug Fixes

* **desktop:** tell the page the full path of the file chosen in a file dialog ([764c13f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/764c13f40a75b8152ce52234bca128036deafcf2))
* **desktop:** start a file dialog below the folder its answer is placed in ([bd6b128](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bd6b12839a8ac7a78d74939a8529374e29fc9d38))

## [0.8.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.7.0...substitute-v0.8.0) (2026-11-20)

### Features

* **startup:** say the launcher is repairing while it repairs ([00fb3c4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/00fb3c4289a377b773197863d76dc4a78599e1d1))

### Bug Fixes

* **startup:** repair an installation whose record names nothing to start ([4f710a6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4f710a6471e317ac542c68f0b81165b62d60ed12))
* **startup:** say in plain words what to do when the installation cannot repair itself ([4e15b1b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4e15b1be53fdc3d1f261f759d88111f416f01805))

## [0.7.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.6.0...substitute-v0.7.0) (2026-11-20)

### Features

* **startup:** repair the installation from the update feed when nothing can start ([50a4db0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/50a4db097bcb24fa038c60e3c5af262d25f83ec0))

## [0.6.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.5.0...substitute-v0.6.0) (2026-11-20)

### Features

* **recovery:** offer to restart ComfyUI from the page instead of the title bar ([385857d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/385857dd7a4ea9a8b4053b6578c29be0f9cbbd33))
* **startup:** ask about a ComfyUI on the backend port as the start begins ([5d4c71b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5d4c71b628f72566049a72542bdcc22c31ace9b3))
* **startup:** offer to close a ComfyUI that already holds the backend port ([ae8d537](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ae8d5376f13faeec40e053b835fb5bdb764e3aeb))
* **updates:** open the update report from the Updates settings page ([18f5f0f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/18f5f0f9cbdc8b92f9515c99169fdad24ddc9831))

### Bug Fixes

* **reload:** build the reload admission's tests on Linux and macOS ([46d542a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/46d542adb7d98fce158ae1f79a2169d99e29eb8b))
* **reload:** keep the window on screen for the whole reload ([9ac8ea9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9ac8ea9ae57b919c25337a844a4cd7aae1650489))
* **startup:** let the port check identify the listener and word its own buttons ([b0b182b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b0b182ba662043f3b639e211a3722e628ac4bb9c))
* **startup:** start again after a kill, and inside a job that forbids breakaway ([930d794](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/930d79447eb548d83dd18373b7a1e7714f93120d))
* **startup:** start the installed release again when nothing else can start ([bebefd2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bebefd26e272252deaf81bb3bc13b20b71f08850))

## [0.5.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.4.1...substitute-v0.5.0) (2026-11-19)

### Features

* **devtools:** keep DevTools available in every build ([de12d79](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/de12d79106c6469ed8a7dd96f92a000e62090f4d))
* **tabs:** show a file dragged over the tab bar as the tab it will open ([785350c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/785350c324968be5d2ae268e0229151ef6ff6abd))

### Bug Fixes

* **reload:** reload the page without crashing and keep the window's frame on screen ([8d68ec5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8d68ec5faa795766e5b13a2a7f0d11cbd79b77f9))

## [0.4.1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.4.0...substitute-v0.4.1) (2026-11-19)

### Bug Fixes

* **notices:** tell the page about updates only once the window is up ([095ff21](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/095ff213a6c2b5f89f59060ee9db2f31b38a0397))

## [0.4.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.3.2...substitute-v0.4.0) (2026-11-19)

### Features

* **notices:** show the desktop's messages as notifications, never in the title bar ([c95acb8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c95acb859a5e886f1d67122c2c47bf9ce6024d46))

### Bug Fixes

* **notices:** build on Linux and macOS, where the caption shows no message peers ([4f907bb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4f907bbbb14f1df362237ce662695b0947206f71))

## [0.3.2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.3.1...substitute-v0.3.2) (2026-11-19)

### Bug Fixes

* **startup:** accept a SugarCubes folder that is a link to a checkout ([5b32316](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5b32316ff29dfba6aa359d8428e2d4ab7707da32))

## [0.3.1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.3.0...substitute-v0.3.1) (2026-11-18)

### Performance Improvements

* **canvas:** copy a tile's surrounding pixels from three tiles in one GPU pass ([277dfbe](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/277dfbe80b3e28bc6358c432c74dbfddc4050fbd))
* **canvas:** prepare acrylic blur about twice as fast on GPU and CPU ([e560fd8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e560fd88788f977213ebe76997ed78ddab76d252))

## [0.3.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.2.6...substitute-v0.3.0) (2026-11-18)

### Features

* **canvas:** blur behind every acrylic surface over the native canvas ([e49ecce](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e49ecce249a9f356d6fafeeead040d9a0b790463))

## [0.2.6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.2.5...substitute-v0.2.6) (2026-11-18)

### Bug Fixes

* **notice:** say that the last close lost work in a toast on the page, not a strip above the tabs ([60a71f9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/60a71f9c55c022639a4b62d38c60b9e93ee066ec))

## [0.2.5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.2.4...substitute-v0.2.5) (2026-11-17)

### Bug Fixes

* **diagnostics:** a rejected backend output names the check that refused it ([8f8d1ce](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8f8d1ce39b460bf8cb46004870fe079ea3d0b202))
* **profile:** a profile whose record is empty, zeroed or missing starts again ([24a8711](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/24a87119efa72e1def641710b6e5084144ec7422))
* **report:** a failure after the window opened is reported as the application closing ([26239b4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/26239b4d8b8a6b55c6ede09721c01519975b584b))
* **setup:** a ComfyUI folder directly inside a drive root can be connected ([a01c24c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a01c24c0ba312fbd5eeb311bc047d8c1018d30e7))
* **setup:** setup says when it cannot use the selected ComfyUI folder ([1970554](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1970554195d22452697a795d9eb9fb67a1f88c58))
* **startup:** launches started in the same instant queue instead of failing ([4ae1e28](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4ae1e28290682eca0416e931ff3698ff5d41be3b))

## [0.2.4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.2.3...substitute-v0.2.4) (2026-11-16)

### Bug Fixes

* **canvas:** keep a workflow's input document available while the canvas shows Output ([591989d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/591989dfb54c6acd159919e909718552118ec22e))

## [0.2.3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.2.2...substitute-v0.2.3) (2026-11-16)

### Bug Fixes

* **startup:** keep a start recoverable when its cleanup cancels a claim still being prepared ([12a9bb0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/12a9bb0a78bc41bb0c262e7f828df7471c79e5f1))

## [0.2.2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.2.1...substitute-v0.2.2) (2026-11-16)

### Bug Fixes

* **updates:** find SugarCubes releases on GitHub by their own tags ([d41015d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d41015d8839da0b1f438096eba5cfd5e3626d820))

## [0.2.1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.2.0...substitute-v0.2.1) (2026-11-16)

### Bug Fixes

* **updates:** state each cause of a failed update once in its report ([2a52d0e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2a52d0e8f829cda1c333e9bb74317064d83b4273))

## [0.2.0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/compare/substitute-v0.1.0...substitute-v0.2.0) (2026-11-15)

### ⚠ BREAKING CHANGES

* **updates:** refuse an update engine from the other side of the attempt-channel change
* **installation:** the coordinator-entry launch grammar and the installer worker readiness envelope
advance a version. Installations made by earlier builds migrate on their next launch and keep
their original files in place.
* **session:** restore workspaces, outputs, cameras and window placement on relaunch
* **integration:** camera-change notifications and free-pan restoration require
the paired schema-2 SugarCubes canvas contract. Deploy matching runtime and
SugarCubes protocol contents together.

Validation: exact candidate governance/format/strict compile checks; 52 focused
desktop consumer tests on SugarProofDesk; byte-identical qualified owner suites.
* **canvas:** Native surface discovery and camera notifications require schema 2 within canvas envelope 3. Upgrade SugarCubes and its native host together. Discovery schema 1 receives an empty actionable unsupported response and cannot negotiate operations. Persisted session inspection schema 1 is unchanged.

Validation: cargo xtask check; full contracts 284 + 1 Rustdoc, canvas 167, host 1554; Desktop typed surface 5 and delivery 3. Native-window restoration qualification remains a coordinated integration requirement.
* **canvas:** keep mask content moved beyond the document
* **canvas:** DisplayMapping and ProjectionSamples consume validated
DisplaySample axes. ArchiveStats adds range-read and range-seek counters.
Viewer proof artifacts use schema 5. Existing source archives retain their
format and cache epoch.

Validation: 19 focused regressions, formatting, strict lint/type checks for
affected libraries, and the release viewer build passed. The previously
failing NVIDIA readback case passed headlessly with a 16384-square source
and 3840x2160 output. Full qualification and workspace verification were
not run, following the maintainer's explicit restriction to these fixes.
The separately reported 0xc0000142 startup failure remains unreproduced.
* **canvas:** canvas render requests and view compilation take Reconstruction instead of a filter; pyramids are canonical Lanczos. Native GPU presentation returns a follow-up receipt. Proof metrics use schema 3.
* **canvas:** rename BlockingInputError to OwnedInputError; CPU frames classify Prepared/Projected pixels and acknowledge pending uploads through Lifetime::did_present_cpu. ProjectionBuffer creation receives its retained MemoryLease. Viewer proof metrics advance to schema 2. All workspace consumers are coordinated.

Validation: cargo xtask verify passed on Windows, including governance, formatting, strict Clippy, workspace tests and warning-free Rustdoc. Ten hidden native CPU/Intel/NVIDIA runs passed at 640x480 and 3840x2160 with final pixels matching complete DAG reconstruction. The large source is 16384x16384. macOS/Linux and manual interaction remain unqualified.
* **canvas:** desktop canvas lifetimes implement feedback() and receive tool,
temporary-navigation and display-refresh observations. Replace legacy viewport
inputs with ToolInput in physical pixels. Navigation::next_deadline returns
Option directly. All workspace consumers and proof adapters are updated.
* **canvas:** image operation Rectangle requires an explicit output translation and axis_coverage accepts signed grid coordinates. Existing unshifted nodes use [0; 2]. All workspace consumers are updated; persisted source archives and host protocols are unchanged.
* **storage:** synchronous splash rendering returns Raster and character painting accepts Raster; callers no longer receive or provide tiny-skia Pixmap values.

Windows validation: cargo xtask verify (4725 Rust test executions, zero failures or ignored tests); governance, formatting, both strict Clippy configurations and warning-free Rustdoc passed for these exact contents.
* **localization:** installer workers require textProtocol 1 and closed product
message codes. InstallerLifetime implementations provide the selected Messages
catalog; InstallerMessages exposes named fields instead of positional key lookup.
All consumers in this checkout are migrated together. Persisted locale selection
and the supported locale registry are preserved.
* **cache:** provisioning cache readiness requires protocol 2. Package the
host and worker together; legacy protocol-1 peers are rejected before
provisioning. Persisted cache markers and generation records retain schema 1; cached
payload bytes remain compatible.
* **desktop:** reload frontend while retaining ComfyUI backend
* **lifecycle:** native lifecycle peers require protocol 6. Parent and desktop
are shipped together; restart the matched host to establish new sessions.
* **host:** lifecycle wire 5 and diagnostic command schema 2 reject previous peers. Rebuild and deploy all roles together. Reporter content requires owned static state for uncertain native retention; persisted authored data is preserved.
* **startup:** preserve failed attempts and native readiness
* **ipc:** carry attempt-bound startup and output messages
* **qualification:** record bounded native startup phases
* **presentation:** prepare admitted frames outside native callbacks

### Features

* **appearance:** follow the Windows accent on the splash, installer and SugarCubes ([8be8402](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8be840231590d9da5ba1d2945fd2867e862a5a72))
* **cache:** bound updater storage and preserve in-use evidence ([910cdd3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/910cdd3106f1a38d2f025182a2fa7a0638e02dde))
* **cache:** reclaim browser profiles after native retirement ([93a8473](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/93a8473c3c389613f35826cc68198920445fc832))
* **cache:** retain extracted packages through native worker retirement ([14b84f0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/14b84f0a2eab04d0969799e06a779703fc4b38bf))
* **cache:** route provisioning data through shared storage ([2ed6d81](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2ed6d81fc4586d8924af1c144d3912cb6a97e14c))
* **canvas-render:** blur and composite frosted backdrops on CPU and Vulkan ([038618e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/038618e4a325faf6111fd8a8f39a63ecf38de648))
* **canvas:** add bounded CPU and GPU retained-view projection ([a1cb29c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a1cb29c11bc8c4497e28663f69f3d09b42f6481c))
* **canvas:** add mask layers and a document selection with edit-local repaint ([b7bcf56](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b7bcf56727a0265ff78dc3f118e607f1a787b439))
* **canvas:** add navigation and transactional tool lifecycles ([a65cdad](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a65cdadb504d6970b2b1dc4553ce3bb957313ff0))
* **canvas:** add selection and mask shape tools with coverage commands ([d9968e2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d9968e2248ddc028d3438245b1eeee768c24c4d4))
* **canvas:** blur native acrylic under the web navigation bar ([f8bcd1c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f8bcd1c4508a54d19205d6d87e07f5ccf4f905f7))
* **canvas:** commit brush strokes on Space and paint Shift-click lines ([3740319](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3740319f5a9c3c8f41fc44c1645bff8e33f49754))
* **canvas:** compare two outputs on the native canvas ([cfb81d5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cfb81d525826819b754e168ec074c1060d6d1a94))
* **canvas:** decode and answer the complete native canvas protocol ([3d7319d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3d7319ddd2977431312bddffc7edc60f3673c7a6))
* **canvas:** deliver pen pressure, eraser and modifiers to canvas tools ([5684dc9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5684dc9a2bb130dc22ff5ae20305ce91699de10b))
* **canvas:** drag fitted outputs out of the native canvas ([067c3f9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/067c3f909dce544c8a65f3cba39fe24d346a7ada))
* **canvas:** draw marching ants and drawn outlines over CPU and GPU displays ([9a76d28](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9a76d28c85318a919631886cc3cbb850b585788b))
* **canvas:** drop dragged-out outputs as real files ([37b4501](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/37b45011d2fdd31acc9d7bf82cc4fb019b27d242))
* **canvas:** edit input documents from SugarCubes' editing UI ([509c5cd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/509c5cddb0448aa7df158e6d1089fe84b7a0d76c))
* **canvas:** embed ComfyUI output surfaces in the native host ([7f09244](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7f09244c3e2957442dbd5b5504531e94457ae889))
* **canvas:** fill zoom navigation from canonical pyramids ([77aa2ed](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/77aa2edf4cca17bee4d8f622df94e9e892e4482a))
* **canvas:** give editing tools a target layer and off-thread coverage work ([8724c88](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8724c881c9fb4eda20382fe0a2a709eb49ee104d))
* **canvas:** host the main browser windowed when composition is unavailable ([5342177](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/53421777efc6ab23e425568384e87773259dfa3e))
* **canvas:** keep mask content moved beyond the document ([decbb6c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/decbb6ce11bbc084995b4228de29a4c78fd617e0))
* **canvas:** keep native navigation responsive during refinement ([e9e61cf](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e9e61cf01392abb3405dae4864048bbdd88946b9))
* **canvas:** keep synced input documents for workflow surfaces ([32507f5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/32507f5732e5668a37b0988b6802379b4e561095))
* **canvas:** log each native surface request from admission to its reply ([625c6c3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/625c6c3ee881cffef9f028b53a07e57567b176a8))
* **canvas:** map, stretch and place coverage for move and transform edits ([ae38d6f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ae38d6f010fc275918c0bc87bfb1540f4f75d876))
* **canvas:** move masks by fractions and snap with smart guides as CuteCanvas does ([a2e7176](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a2e7176e45c35ea2291161158f280430a51a4aba))
* **canvas:** move transform boxes by fractions with snapping and turned cursors ([93d0c1b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/93d0c1b626ef506f8f2cc5bfaa0547d28af7eda1))
* **canvas:** move, transform and resize shared mask edges in edit sessions ([5fa981f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5fa981f02e6ff353e5e2830d19463a956d1e44d2))
* **canvas:** navigate native outputs through shared controls ([27ced90](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/27ced904ba6a7cbbae8cfeb7fb4c246f8bfedec8))
* **canvas:** negotiate native surface capabilities safely ([1229262](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/12292624db4603a246afafea681fb6778fee0702))
* **canvas:** offer Move, Transform and Resize shared edges in the editing UI ([40ce43f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/40ce43ff3a81f980fa515361b5dc23118cdf36bb))
* **canvas:** paint mask layers with Brush and Eraser tools ([62a8f73](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/62a8f737bec172d2d92bfc955fd4d2fd319e14a5))
* **canvas:** persist input documents in validated session archives ([0acaf1a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0acaf1ab7422032dea3dc0e0ce6024a262bad3a9))
* **canvas:** prepare batched GPU display frames ([c7d9596](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c7d9596042c5f42a4351d509221874c97b8f719f))
* **canvas:** present JPEG final images on the native canvas ([6054458](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6054458ff4b096b9a4556d21fc021977a3eca55e))
* **canvas:** present live previews on the native canvas ([3fd2455](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3fd2455ee50a82e302f1e78a085324f40dd867a4))
* **canvas:** present the embedded canvas on an opt-in GPU ([20046e2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/20046e29977b7556900667c80cd11e2054dec654))
* **canvas:** provision, capture and restore workflow input documents natively ([768a1dd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/768a1dd6f018e6c8f9990eb7bab17b28f3395111))
* **canvas:** publish the settled camera of routed native gestures ([945440e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/945440e74b8191ce06c5ff86cadb06934aad2c9c))
* **canvas:** render native editing cursors at the display's DPI ([a181b20](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a181b20768d7057d0cf1c47b6873340e8be8958a))
* **canvas:** render revisioned documents with retained CPU repairs ([5a36ff5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5a36ff5398b2ad830e4bcf67bee31b29dfd6f29a))
* **canvas:** reshape masks along shared edges with CuteCanvas's geometry ([cd694b7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cd694b771d6e1428d63fbb3e60b316fa8a916d50))
* **canvas:** restore inspected native cameras immediately ([fee1e4f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fee1e4fb2cd769b86b8d5cfa70078c1864e2a11c))
* **canvas:** retain immutable GPU viewport generations ([7693c39](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7693c3971278e4ba7c85fb1bc15dc3c8bc38ab48))
* **canvas:** route native canvas gestures in the host past web occlusions ([364a88b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/364a88b07c2dca3edff747e6e32802c448a14557))
* **canvas:** route native input through portable canvas tools ([37ca0b0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/37ca0b01ffc0522804ef939ce4e6b9c2717fa372))
* **canvas:** show editing cursors and preview Shift brush lines ([28a8a85](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/28a8a855787647aca6134279bec89c2b23f935cc))
* **canvas:** show overview grids on the native canvas ([dad2a5a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dad2a5a8ee673454254d5b434b21e1b8f821e78b))
* **canvas:** show the dragged output under the pointer during drag-out ([34fe23a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/34fe23a068328d65152f118b852e87d868b8b6c3))
* **capture:** authenticate independent backend custody helper ([a551dfa](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a551dfa0a9da1263add64bd8aeeb4f467206c858))
* **capture:** retain exact registration and native attachment custody ([c090cf7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c090cf7e2fda86e20a58579f354d67cbc592662a))
* **comfy:** validate managed launch and readiness metadata ([e08654d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e08654d4f5d62c7212f6aec32c0a560f6671a0a6))
* **configuration:** validate explicit ComfyUI startup inputs ([f778dbf](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f778dbfa9c065642be537342a4ffcfb8b17ccf7f))
* **console:** retain bounded styled output transcripts ([14fbd61](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/14fbd61b8df3da5695db267c4910bd5bedf03aa2))
* **contracts:** admit durable desktop session checkpoints ([33efbe1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/33efbe11f7db1a7b39ff4b90ca6be9ac883f7f0c))
* **crash:** read preserved committed incident history ([982f9ff](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/982f9ff7582911fc284fc17e66467ef929abdfec))
* **crash:** retain bounded native capture registration ([ac5b696](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ac5b696e70116a328386d15f5bfa59666c57266e))
* **crash:** validate bounded finished report metadata ([5401416](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/540141608d859c32e557bef347b1eb82b42f75cc))
* **desktop:** bring the embedded page and browser into the memory budget ([ad99610](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ad99610098cc12e2b4aa9107a9c974750e07f0d6))
* **desktop:** carry oversized panel messages through a host-owned bulk origin ([23849d2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/23849d2310227c4afea153cead49575460ce32ce))
* **desktop:** keep keyboard focus and pointer state with the composed browser ([ffc72da](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ffc72da625f55fa9544aa257c8da49af5b71a84f))
* **desktop:** keep keyboard focus with the windowed fallback browser ([d49b91e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d49b91e8e2b40cdf354890082a034041b5711de0))
* **desktop:** keep the composed browser and native canvas aligned across DPI changes ([f53888e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f53888ee72a24c5ec33ac1693a4098d1bd569f47))
* **desktop:** let the window ask the application to restart so a prepared update applies ([9cc5caa](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9cc5caa151a6ded4a766ea03bc1f7b304e2ccdca))
* **desktop:** let Windows shutdown and logoff wait for the close save instead of ending the app abruptly ([22e1853](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/22e1853f1cf8293265e6108bf7c12ce19f19986f))
* **desktop:** observe bounded native activity and UI progress ([2547ed1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2547ed11be1a6a0b3d7f671b4fef2edca91d236a))
* **desktop:** reload frontend while retaining ComfyUI backend ([c8d86c7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c8d86c70d8241feaca74a8ba88bb99c6d2a10094))
* **desktop:** retain staged native browser and startup ownership ([6107858](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/610785802ca27232a115426aa8cdafe113df98ac))
* **desktop:** show crash reports in the Fluent report window ([f46776c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f46776c263bf290aa01fdbdbeed00a24af3727bf))
* **desktop:** show page cursors and accept file drops in the composed browser ([a0781b8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a0781b854a4c1d6f61ac587606d2b0873c9382d2))
* **desktop:** show startup failures, the unresponsive-window question and update failures in the Fluent report window ([2cffe19](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2cffe19ac59a8218b7273b236c6386738ae725f4))
* **desktop:** show update readiness, the restart offer, saving and the not-saved notice in the window caption ([9eaf461](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9eaf4613f750ace92b12f20a6ff02187e16c95fe))
* **desktop:** support trusted frontend workflow and image downloads ([175e7b0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/175e7b0fa1a2ee3405c293222ad0d67fe452d5d0))
* **desktop:** tell the user at start when the app is updating, was updated, or went back to the previous version ([0c68a2c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0c68a2c7906f5a84199ffbed538124e5bebad9ca))
* **diagnostics:** bind crash storage to a protected local root ([08acfe8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/08acfe876ba31becab95ad31c0c6a8d10c129183))
* **diagnostics:** preserve complete helper and operation identities ([49b3cab](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/49b3cabf4b0b66491409150ac1b88a166d31acd6))
* **diagnostics:** retain bounded operational history across host lifetimes ([3474d96](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3474d96079c167b4ff98e85287d7afaef51c312c))
* **diagnostics:** validate bounded helper requests and transfers ([0bb11bd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0bb11bde734becdc8b95e1b3a10ac1294964e8fe))
* **entry:** a second launch brings a responsive copy forward, waits for a closing one and asks only about one that has stopped responding ([a3c333e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a3c333e53700a824a7a62f5ff0e78f7695ccfbd9))
* **entry:** show a launch waiting on another copy within two seconds while it keeps forwarding ([b61736d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b61736d25ca7eb9b9851ad9c510a5f68d6d1470c))
* **entry:** validate bounded coordinator launch requests ([bf7ddf7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bf7ddf75b574fa2f0e3c9786684cd0cdeef251a7))
* **execution:** authenticate bounded diagnostic helper transport ([0b85cba](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0b85cbaf44e5d00487fe6fdb277ac4c307f6925f))
* **execution:** authenticate coordinator entry requests ([b602d44](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b602d445b41a135fa22f4f4065d90ecdbffb072d))
* **execution:** own authenticated Windows lifecycle transport ([8ec9bf2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8ec9bf2c9049286f16d8b2a80feb49eba623eba0))
* **execution:** own bounded jobs and observed worker shutdown ([2d4d51d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2d4d51dba1a4f74433fd147ba1ab81dee87971f6))
* **execution:** own bounded native fixture event lifetimes ([00d3849](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/00d38493b89fe5bef680867f9c2f462612dc7e6a))
* **execution:** preserve fixed parent deadlines for child enrollment ([d5a7ade](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d5a7ade939f20ad1707eed15daf72997f36ac6b8))
* **execution:** retain native output and symbol cleanup custody ([5f77cff](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5f77cff743a12640bbf76220794dc37129762e0f))
* **host:** tell SugarCubes what Substitute serves in one host description with every configure ([7d4467e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7d4467ebfa8a5d9351a7cba3d1c588d383456050))
* **host:** verify complete frontend within bounded startup jobs ([5e37fb4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5e37fb493236a1160d2d0149fbd93c6d2ac09842))
* **image-ops:** add demand-driven tiled image graphs ([7aa3627](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7aa36279158e72b5a7000a0000a43af8822cc018))
* **image-ops:** evaluate tiled DAGs on explicitly selected GPUs ([b1dcbfa](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b1dcbfa3ca16c5e35f150313d611ba637fff1ed2))
* **incident:** model bounded fault evidence and eviction history ([075a6a8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/075a6a8a1171e67454da82332bf0bd4bd078f859))
* **incidents:** add protected diagnostic storage transactions ([ad16fe3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ad16fe3474b3f9e6fecd3b1d74eb992679505886))
* **incidents:** coordinate durable reporting and settled recovery ([b716785](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b716785544e7ef710290986e8f42647c432d2a29))
* **incidents:** migrate summaries and preserve durable acknowledgements ([d30b6e0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d30b6e0b372b0a31a8d00cb370c9d866343936af))
* **incidents:** preserve bounded payload-discard journals ([10c7c7b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/10c7c7b41e2caeb6f0ae30632144b928b4936754))
* **incidents:** validate bounded diagnostic records ([ef36edc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ef36edc9e81b491dac33bfebd04ca550247ce226))
* **incidents:** validate capture disposition journals ([567debc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/567debce718c1e199a56a66ba2f5f25c67bd994c))
* **installation:** migrate earlier host data into the installation and keep host storage inside it ([13efbe0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/13efbe0be68e147d56ff181bfe08558c6e7bc67e))
* **installer:** add recoverable native installation and updates ([a1b677f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a1b677f97ccfc7baf3ab9f541313db9ce2dbe602))
* **installer:** integrate native setup with shared UI owners ([fe3cc31](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fe3cc31e86a8e62fd367da41482d1ba3ff01ae6e))
* **installer:** run provisioning on Node with system proxy support ([3f66e3b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3f66e3bb818e1d408232530fb6ff38acc918a523))
* **install:** keep SugarSubstitute self-contained in one folder with SugarSubstitute.exe at its root ([1fc2dae](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1fc2dae95cfdab4a1406be399db6e874c0d4ea14))
* **ipc:** carry attempt-bound startup and output messages ([d876657](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d8766575236c12e189eaf14616ff4fdeaa170f15))
* **ipc:** expose native write admission and exact revocation ([7c5a1bc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7c5a1bce1232ab7980ba20241fe7acf4ed575e87))
* **ipc:** preserve authenticated sessions during idle receive ([8bfc4fe](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8bfc4fe148a2f7d5799e28bc67847b112c13e8f1))
* **launcher:** return to the previous release when the current one's engine is damaged, and say when a reinstall is needed ([52ceed8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/52ceed8726b0948742098abe47e1e59041841bea))
* **launcher:** show a small "Starting SugarSubstitute…" splash when a launch takes more than two seconds ([82831eb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/82831eb2a9d15e4f42586d459ca69179c1bb9daf))
* **launcher:** start the selected release's own launch engine from a thin stable entry, with a fallback ([e3ad505](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e3ad505b57020e7ef8faff23c7591dfc34fe144a))
* **outputs:** verify and retain exact restored media originals ([38b26a0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/38b26a0524eddd358697fcb63b121fa9634f4063))
* **profile:** bind browser authorization to native main attempts ([38d46c0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/38d46c0f13a54160c246b89008de9f165b936e5e))
* **readiness:** verify retained frontend and connected backend sources ([8cf96f0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8cf96f05b080e906e471f2bd53f11589aeb1a6f6))
* **recovery:** restart desktops under a fresh capture supervisor ([1785fd5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1785fd586e57462feea0e94d5bffec5699ff104e))
* **release:** publish an installer with each SugarSubstitute release ([661e90a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/661e90a9e3e036ede6e60e75d43adb844b236923))
* **reporting:** add scoped native incident report surface ([f58ec45](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f58ec45076fe92eb3a75e7564e23fcefd87080e1))
* **reporting:** coordinate authenticated native crash reports and exports ([5cb09d2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5cb09d284f62feede36e109206368ced30782a56))
* **session:** restore workspaces, outputs, cameras and window placement on relaunch ([1b46eb2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1b46eb2a92a8a9f41e9b615e84f0831c35ce0603))
* **setup:** install SugarCubes from its registry archive, exactly as a registry install ([540b500](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/540b5006e5c69edb58e69cd078510b135a832449))
* **setup:** let a downloaded installer install even after its built-in update information expires ([6554e01](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6554e01303e1544e175512ad5eb142ea1a54fd35))
* **splash:** preserve selectable native output across console updates ([1c92e69](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1c92e69c2e811609bcb973b29ccdf3986f6986c7))
* **splash:** render bounded styled live console transcripts ([7d2b631](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7d2b63162116e3bdf0d8ac90b15be7fa674e309c))
* **startup:** apply a prepared update by restarting through the normal close save ([3dbf4ef](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3dbf4ef9542bb98eef280413439af538c799e4c9))
* **startup:** prepare native lifetimes before event-loop admission ([5156f2f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5156f2f23bc39ff9abfbec1abf258662f2c6b42c))
* **startup:** preserve original connection and frontend budgets ([f7c3b34](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f7c3b34e0c4474d61abfb82543ee221872fed2be))
* **startup:** retain authenticated launch custody in snapshots ([0729aeb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0729aeb02d8cdbda9700b060027bc1df02068820))
* **startup:** retry readiness within original connection budgets ([4418b0f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4418b0f1d3c27ec660c6d5218738c2265ff29ef7))
* **startup:** sequence current main-window authorization ([8da2e27](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8da2e2730ffc12501d683374139ec99ad73f2279))
* **startup:** show close-save progress, the not-saved notice and localized caption text in the window ([e8259c6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e8259c63a52a0751e46dec942e161697803bd41d))
* **storage:** preserve and recover diagnostic summary migrations ([4a39ffa](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4a39ffaaccfe526c15e6bb9f764d87509aea52b1))
* **storage:** retire an owner's files only below an ownership-verified folder, restart-safely ([683d9ee](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/683d9ee205b602be53841bee57acdfb86a7a43d4))
* **storage:** settle protected payload-discard transactions ([4c48c0e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4c48c0e26e1196c63dfb460780f6e3c0162ec2c1))
* **substitute:** show What's new inside the app from the published changelog ([357d821](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/357d821129d903b62c9290c6fd077b66ef27d6a8))
* **supervision:** admit owned diagnostic process families ([6f3f7f9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6f3f7f9c7f36e370bb10a77dd21c13838a375687))
* **supervision:** associate managed launches with owned output ([ecf8ac8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ecf8ac8af394b9ffdd76b039bf65730924ff6cd1))
* **supervision:** bind bounded output capture to owned launches ([7e23fb6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7e23fb6429a734b9315813766be81b740cc7035b))
* **supervision:** encode versioned lifecycle control messages ([d39c55e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d39c55eb87e7d8f0aba635ad461e8deaf07ce532))
* **supervision:** enroll and authenticate contained lifecycle clients ([b3a5301](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b3a5301f22a555a131dac03d11eabf0c76318856))
* **supervision:** retain account and backend resource exclusions ([b0faad8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b0faad81700a0976a84aadaad5d84ecb22cd9818))
* **supervision:** retain entry claims and bounded record publication ([b802a89](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b802a8909c631f261caefaa7d13602b6e0934ae3))
* **ui:** one Fluent report view for every native failure surface ([2153617](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/215361782962cd771ded598e98b257fda2a6cb70))
* **updates:** answer the page's update status, check and restart requests ([9a89195](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9a891957026ababa84ff1494046c51c2ee63b9d4))
* **updates:** beta-eager builds check at start and restart into an update prepared before the window opens ([9e39e93](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9e39e93864e5a0ba3c8252673896bba5e691546d))
* **updates:** check for updates from SugarCubes' Updates entry and show the real channel ([e869ce8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e869ce8d63885acd17450c18c949c304c9507af1))
* **updates:** check for updates on a schedule and resume interrupted downloads ([eae947f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/eae947f8fc00a415e1a203cd565a62fc289b6ffb))
* **updates:** compile the beta-eager or standard update policy into each build ([526d35b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/526d35b79308609977fa5b96d5b9f6797fba8a8e))
* **updates:** export the update report the window shows to a file the user selects ([7773cc6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7773cc657cbe20e3c7c6b5ff16754ea84f8c7a4f))
* **updates:** integrate authenticated installer and updater lifecycle ([410b9b2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/410b9b2ca610d46329a46e54d5c462e703b9099f))
* **updates:** let a host step hold the splash line, leave window lines and report its failure ([7dab334](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7dab3344c149a10b3fb83c7cf20256a89936de4a))
* **updates:** read the running, prepared and rolled-back releases for update presentation ([d6ee6aa](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d6ee6aa935fe80954312113e9f41cb19500bc11b))
* **updates:** remove old app versions nothing can start, so updates never fill the disk ([a288ee5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a288ee5c3fe12d1c8715cfad087f90a10d519a3e))
* **updates:** report each update attempt's progress and result to the app that started it ([cb6ed61](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cb6ed6112b13f6a03a90d34dbac8a1f86e3ad65e))
* **updates:** show a failed SugarCubes update in the update report and export exactly what it shows ([8c998de](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8c998de5c49ed0f924401cb35e06e1fd0968e483))
* **updates:** show the coordinator's update status in SugarCubes' Updates entry and restart from it ([1536312](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/15363124677611b6dbbacbe0af46315dea40bb41))
* **updates:** show the coordinator's update status in the window and start again once after a restart to apply ([ea3c4d6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ea3c4d6f0272eb8d5d3910a79d5c05bd1fcc68ff))
* **updates:** start a prepared update offline once its signed metadata has expired ([88496b4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/88496b4bd618140b0192bfbf5fb928bb357b130a))
* **updates:** tell the user in the window and on the splash when the app updated, repairs an update or runs the previous version ([96af700](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/96af700beaeecfd1cffa36e5b21bf111c2d19e1a))
* **updates:** turn a failed, restored or unchecked SugarCubes update report into the failure the window shows ([db37f89](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/db37f89c5019b9a67b9a4b895f693fd5966a7e04))
* **updates:** update SugarCubes during the splash, before the managed backend loads it ([09832d7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/09832d77e4a2b7e5a3abb7ff2ec67c5424bf4f26))
* **viewer:** add native tiled PNG viewing and CPU navigation ([ec75ae5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ec75ae58a8891af6e00af90d1a5e7a55e3ceae21))
* **viewer:** present canvas frames on selected native GPUs ([b135d06](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b135d0637f659ce2d95df8c3cd3a6c020b9f1e5c))
* **viewer:** refine large images from sparse previews ([595d609](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/595d6090c3c78d947743e8c029ebc01198dc81bd))
* **workspace:** keep everything authored at close, or say at the next start what was not saved ([ad4888b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ad4888b58b950c6b12d1218f4411b5c2f7a98f1d))

### Bug Fixes

* **appearance:** match qfluentwidgets native accent variants ([b184d1a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b184d1ab12bd7b75c3f8b623f57decaef83f18c8))
* **canvas:** adopt a finished output once the outgoing document's last display or render retires ([db17080](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/db17080bf45ef0eb538dbc1aefbc9b8aa16b93af))
* **canvas:** adopt native grab cursors and constrain panning ([5889889](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/58898895d51ca2efb0e96becb26829cea734d79d))
* **canvas:** anchor the canvas runtime cache at the installation root ([2d227cc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2d227cc001d684ddeef60aecdb6d6b555795070e))
* **canvas:** answer a panel move once the canvas hides instead of waiting forever for a frame that cannot come ([39d4bc1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/39d4bc1fab200b937dea1f196bb031a5d7d1c5b0))
* **canvas:** answer every viewport request instead of leaving it waiting ([bb5b9cf](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bb5b9cf1b61ab3494d35ab9bd6138b19d8d6f81b))
* **canvas:** answer large workflow syncs instead of closing the application ([6b40828](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6b408280cf39e63b60977c33140d401e074d0850))
* **canvas:** apply the reported display rate before startup and attachment finish ([0f4f616](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0f4f616ad49e621deb410a401db0fc9f93c603e7))
* **canvas:** bound native requests through cancellation and teardown ([0e6e660](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0e6e660168be551e62dbbf0ed94fc1793b025197))
* **canvas:** charge kept coverage results to the document instead of their jobs ([de10fbe](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/de10fbe6e4b720b3370659385f0e33ec95769338))
* **canvas:** clear each composition update so earlier frames never show around the document ([90a06f5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/90a06f52446ae27fde95331b8dd7f98e90210afc))
* **canvas:** coordinate Vulkan surface configuration with GPU work ([b986436](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b9864361495396406e900b19764b42df77d5fa2c))
* **canvas:** decouple event-driven native presentation from reconstruction ([c973f4c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c973f4c9fba766a3b3542cda502b2e1bff9902ec))
* **canvas:** drop a frame the canvas cannot accept instead of ending the app ([b37e07e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b37e07e3c0feb1b3c325c6e8c861f7ec50abb67e))
* **canvas:** give every deferred canvas selection exactly one terminal reply ([69aa87f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/69aa87f489fc42d6b9c80d1881f68228da7e709a))
* **canvas:** hold a finished CPU repair until display work releases the backing, even after presentation is revoked ([ea1f9fd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ea1f9fddedcd1364c0032e8a0c3b0587eca08b15))
* **canvas:** keep a pending click across the capture release of its own button-up ([bf532ff](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bf532ffe9c1f6db9363e5b18804a48f662f803dd))
* **canvas:** keep detailed pan repairs active during drags ([cb90cef](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cb90cefeada81808b1827089fd7a129d52df25b2))
* **canvas:** keep every output on the shared view when switching between them ([54a3396](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/54a339612282a8fb1bb1114a1531c37a987c456a))
* **canvas:** keep input card previews live while a stroke is drawn ([d0e1a8a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d0e1a8a78a9ba8569dc140076655e6b7d2621d5c))
* **canvas:** keep native GPU presentation off the window thread ([d909dda](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d909ddad4ca4eb644a10071872592f26b48c5b5f))
* **canvas:** keep showing live previews after one is withdrawn on an Output route with no output ([e77717d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e77717d888a6c92190707d65a091d957be1415c1))
* **canvas:** keep the app open when dragging an output out of the canvas ([29771ba](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/29771baa39b520e0ae2496ee19528d3f23bbe6f3))
* **canvas:** keep the app open when the canvas grows to a large window ([ed67697](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ed67697d0c3e0b0dbf3c9f538aeb707021cd1edf))
* **canvas:** keep the app running when the first live preview opens an Output route with no output ([d3d689a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d3d689aeb10fb5930cfcc645ebf747a3a6f7af2a))
* **canvas:** keep the display refresh rate across canvas documents ([560aadd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/560aadd6520edd040244aa51f2a213d6157110dc))
* **canvas:** keep the image on screen while the window resizes ([2c8432a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2c8432a962e0d224ce426c43ec37f74bf7022b30))
* **canvas:** keep the native canvas visible while its panel or window resizes ([e6e708b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e6e708b5b5dfcf8e14bbde56d000172351f86a00))
* **canvas:** keep the window open while an output is dragged out ([557d8e6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/557d8e6c5c486f461c2a0bcc87bb7990c7c4e447))
* **canvas:** land a shape whose document changed while it ran ([565f84f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/565f84f6e1822c9984ec42102abe4e3fdbe81e5b))
* **canvas:** land every shape drawn while earlier shape work still runs ([acd0f9e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/acd0f9e8044cb2fe03f94ad889c7902dd4b61240))
* **canvas:** let a routed double-click from a zoomed camera reach Fit ([34f0620](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/34f062008932ed7b75545a7a0a01e78fbd7c8c95))
* **canvas:** load a mask file picked again after its loader moved on ([69e89f2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/69e89f208145454a9187d39b91004d32d05ee95b))
* **canvas:** match CuteCanvas selection boundaries and snap targets ([3e605b9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3e605b9aecf90799586e72a6a51f79eebecd6a4b))
* **canvas:** open workflows without an input canvas on Output without an error ([93d0e86](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/93d0e86d742ae8bca086ff27ea3410ab16be7ccd))
* **canvas:** present mask-only input documents on the Input route ([364682d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/364682d8ec147bc7a5a72fa27c2219672b5b2650))
* **canvas:** preserve detailed coverage during navigation ([52cab81](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/52cab8108235496081f86dfdf8c700a7b7da4717))
* **canvas:** preserve document custody during surface replacement ([bfa4f78](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bfa4f784bf532208f3a0dfd79952c37ce491e292))
* **canvas:** preserve exact restored native inspection cameras ([1a3f1b0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1a3f1b03d1e202367ac8e3c3ebf1480fce3dc694))
* **canvas:** preserve exact sampling phase during retained pans ([8c13545](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8c135457016c43e4d382986afdbf1348a9a071f0))
* **canvas:** preserve native presentation through temporary outputs and edits ([fe075c1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fe075c1466717bb1b8fb6a35fee7b652e4f1f007))
* **canvas:** preserve native presentation through temporary outputs and edits ([5901a06](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5901a06d5a3b972cea1bcc53c6f125e5da2240ad))
* **canvas:** preserve viewer focus after mouse presses ([5ace878](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5ace8787fa850fa0c0d18d3585f9d4532a09235e))
* **canvas:** publish tool cursor feedback before render polling ([501970a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/501970aeaba687f5dc709418aadd5898a2c9498d))
* **canvas:** rebuild the main browser windowed when composition binding fails ([681093b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/681093b41abe5646160d6b55135ffd970705f24b))
* **canvas:** refuse input work the memory budget cannot hold instead of closing ([dda0a27](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dda0a27144abf371a095f9d1d13df5608fb23b3f))
* **canvas:** resolve mask feathers instead of leaving the modification open ([90ea34e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/90ea34eda2d7f899a36c90765e3f37e2cc04fba0))
* **canvas:** resolve Transform in place on Enter and Escape ([ccb428a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ccb428ae759d125305684a3b9e0486e2cee40456))
* **canvas:** restore input documents whose base or mask file ComfyUI no longer has ([aa6bd36](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/aa6bd36a961ff0c0cf09584dda08f74229e2527a))
* **canvas:** retain covered native frames with sparse previews ([633ca18](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/633ca18fd794d5a4f439706f43bc46f0a7a70484))
* **canvas:** route no canvas gestures for a windowed main browser ([f346389](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f34638936a7d37885a76aedc83972dbf2b0ebbdb))
* **canvas:** save unsaved input documents when the canvas closes ([b94ec90](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b94ec902f3558919ea64708234f437ae8a0bf7d8))
* **canvas:** say what happened in every canvas error reply ([80e2171](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/80e2171f2c600e52415aeffdb1848e3e8aeddd9d))
* **canvas:** seed regional masks while a new canvas attachment holds the shown document ([73f5d8a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/73f5d8a4e7b36eec244f05fd24116f1728316311))
* **canvas:** show input documents on the Input route before any output is selected ([2933b08](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2933b0872c44424d6dcf40db6b8eda86ea6a4530))
* **canvas:** show navigation hands only where the shown output can pan ([0b7822f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0b7822ffbf8e9e40043de4ea1b5df719cd10b84b))
* **canvas:** show the window's Mica behind the embedded canvas instead of a grey matte ([4d6da9a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4d6da9a962b9ba5742b6a5f6d19197fd2cba012d))
* **canvas:** smooth retained navigation and bound GPU readbacks ([eace274](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/eace2741d377e42798896f7620983add31e2c6fc))
* **canvas:** tell the page why a canvas request is refused ([e70ccef](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e70ccef8b3b9ece3ce30877125a4a953b686ef9a))
* **canvas:** wait for the host instead of failing canvas and restore work on deadlines ([f5708ae](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f5708aef20ea312ff2cdf17e0b58d09538a40fb8))
* **capture:** retain native owner and first cause across unwind ([e714eb9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e714eb9331d0b8e44dfb9ac44b339d2fd7901372))
* **coordinator-entry:** recover an election from an unreadable single-instance record when no owner is alive ([1f640b8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1f640b82d95dbf2e880fa6d3bd5bcfb98d8c39b9))
* **coordinator:** exit after "Cancel loading" once a SugarCubes job it started has finished ([84fd514](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/84fd51456d271b7f47b971cc51050975e4f8db6d))
* **coordinator:** exit after a failed backend cleanup once its SugarCubes job has finished ([d3176e7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d3176e79275b38dfaf3858cb87e009d73bf51ebf))
* **coordinator:** exit once the last desktop is gone even when shutdown passed its cutoff ([3226c7b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3226c7b3f0ec342312a0de06f75a510ebe88254f))
* **coordinator:** let the workflow queue watch connect ([c3ae625](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c3ae6256c4acdd41a49c11fb6fddaa4d4139c42f))
* **crash:** account canonical verification directory outputs ([e981776](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e981776ac9b0b4c8abe557da9c10454695807916))
* **crash:** authenticate inherited handler registration ([cc19beb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cc19beb6705e0d32b32eafba1a3c8bd15c8c2a29))
* **crash:** inspect protected native captures within storage limits ([50b0e75](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/50b0e75e1c2c34ed625a826a27764f164c5814c8))
* **crash:** preserve captured dumps through checked retirement ([e4763b3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e4763b3c34ff8580a7f5cf1278c2cadae9741b59))
* **crash:** retain the failing host operation and error category in incident reports ([ede9f4c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ede9f4c8ab4b14d8a118f285f0b8a153b4d01e16))
* **crash:** size publication inventories to observed entries ([291765f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/291765f96ccfaf54b613b6634c25dbaeed4e0367))
* **custody:** measure the final Finish exchange from observed dependent settlement ([95e1355](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/95e1355e235e138d77808d452f8a616348dca8f0))
* **desktop:** admit valid recovery and COM startup state ([945d09e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/945d09ea889cb7ad2805141ff9d18b6d5714f5c7))
* **desktop:** build the updates and release notes commands off Windows ([e33f006](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e33f006559535bdc14aae1fb3e5dd9b33307c110))
* **desktop:** deliver composed-window mouse input to the host window ([c1996f3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c1996f3139e985e1f8730c9e64067f746d42b8f8))
* **desktop:** drain final output through checked shutdown ([ec5f621](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ec5f6219ec2e30847b6049b7f78bf62a16665565))
* **desktop:** drop a page message that arrives after the window began closing instead of exiting with an error ([3161ca5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3161ca5eb87bfd29713de94aa34ecd9af14b1849))
* **desktop:** keep a pointer leave inside the page while it sits below the caption strip ([ec55c5a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ec55c5a7fd824208504d8af7b3434dbc4f7da082))
* **desktop:** keep a repaint sent by another program from ending any app process ([86a9e48](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/86a9e4800cee910f280569cb42cfad64983c9912))
* **desktop:** keep frontend readiness bound to owned evidence ([f5bc91c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f5bc91c3d117b50401b4120c902766881887d478))
* **desktop:** keep the app open while the browser stalls panel messages ([ec3f69d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ec3f69d3ef597e2bba206f7788065095ef0353da))
* **desktop:** keep the update message line from covering ComfyUI's workflow tabs ([b79e40d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b79e40d0114d910ccd71d57430f7526858cb4d2f))
* **desktop:** let a press on the update message's words drag the window ([19a7b44](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/19a7b44c730a1bd21d46ed17cf3fc8b76ea98c0a))
* **desktop:** let the caption strip above the page drag the window ([f002a8b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f002a8bf41638e111e43c2a5e96e7720f1de8d52))
* **desktop:** move the window from the page's titlebar under native composition ([290bb21](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/290bb219bec777eaaa3ef7630449b53b43bf8a66))
* **desktop:** open empty native console without startup failure ([30e2b89](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/30e2b890c8e51ed209fc869c041f8e72954e6139))
* **desktop:** preserve frontend handoff and profile retirement progress ([7ae8b35](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7ae8b358bc59a7d44ce0dd4a86fef44124d2e1b0))
* **desktop:** preserve splash logs and retire acknowledged launches ([263f29c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/263f29c2a76f549b9e82234fd3d41754be0ae1e3))
* **desktop:** preserve startup and final teardown custody ([aeb5cf9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/aeb5cf93e26e49f2809f555c62fff2ad4cba55e7))
* **desktop:** preserve startup on inactive desktops ([631516b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/631516bf9aa7e363f6724c9c98330356d14e15ae))
* **desktop:** project bounded frontend console diagnostics ([d54118a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d54118a08a9e19125f26de2a7d404087c43df599))
* **desktop:** queue native pickers outside application callbacks ([36bf9be](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/36bf9be9ebd60a5365db1290373a26e053cfb45b))
* **desktop:** rebuild routed hand cursors when the main window's DPI changes ([b7dadf4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b7dadf4f377d509a16cb0afa5d5c2afc87e79eec))
* **desktop:** relay every first-failure fact the desktop child can emit ([1ddd698](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1ddd698ce19e01bc4042b3b9412faccc4f8f6242))
* **desktop:** report incomplete frontend bootstrap stages ([e65848d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e65848ddbd446145e31dba6a2d9ca8fc7e9ee4aa))
* **desktop:** respect navigation scope when retiring retry predecessors ([f0e0930](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f0e0930dec333e2c79e74b1431ca0306fb110fcc))
* **desktop:** restore startup rendering and immediate relaunch ([e40ed14](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e40ed140a9a765fd7c937b4e1ecf42237f929146))
* **desktop:** retain pending output and confirm native Main absence ([316f39c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/316f39c7d714d2bbdc310107f6194cf03bd448fd))
* **desktop:** run the application window with the user's own profile folders ([d0c8359](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d0c835984bc5cef5cce4b1044ddbd70c93b4329e))
* **desktop:** say in plain words what a crash report offers ([c41547c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c41547c375d58f0f26f21720fab1cd7adc149ea4))
* **desktop:** scope precise timer resolution to visible animation ([8e519fa](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8e519facd63d8011889242162740b5140b4b772d))
* **desktop:** serve bulk transfers to the page's own Fetch API calls ([8112621](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8112621c5185c197e2253dc466c06b74586259ab))
* **desktop:** serve the bulk channel from the ComfyUI page's own origin ([816b7be](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/816b7be647cab7e22f7c47ad2f4d834a023da6a9))
* **desktop:** show and centre the splash on Linux, checked by an Xvfb launch in CI ([d223761](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d223761ef03aee2f11a2e41662c92d25a010b4f9))
* **desktop:** show the unresponsive-window question's progress and failure in every language ([16d5e6d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/16d5e6d2180f6af773ca34eb69d95cd40f917273))
* **desktop:** size setup and report windows for the display scale they show at ([1daabae](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1daabaecfb711223c7dd077c2fc96fc42d3b27c9))
* **desktop:** stop a repaint from another program from crashing the app at startup ([d3d0c24](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d3d0c24576ec652f7075efb5d6d7ce1159d53fec))
* **desktop:** stop Windows drawing its own caption buttons under a maximized window's ([f539cdd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f539cdd195db3c5795e5f6bff74d91e7cecc045c))
* **diagnostics:** keep the app running while another process holds the shared history writer ([7026a2b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7026a2b3290ff6852fab32200ee7672c70b20c35))
* **diagnostics:** let a process exit cleanly when another process holds the shared history writer through its close ([6b2fd74](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6b2fd7477354522590bc53eab0e3e7fec70db81a))
* **diagnostics:** name the child step and concrete cause of desktop delivery failures ([72dc17c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/72dc17c8bc9546811b80174012c5428b3ae395d9))
* **diagnostics:** report why the host refused a bulk channel request ([5e68d33](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5e68d337b24abd1fb52b412c34286618026864ae))
* **diagnostics:** show the non-sensitive causes of canvas, input-document and setup worker failures ([0992578](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0992578902818bbffff5e507ed9f3a6552ad98d5))
* **diagnostics:** show the non-sensitive causes of startup, activation and setup failures in routed logs ([9fa3066](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9fa30664e7e08f73195c27b71613c8baaf0adec4))
* **diagnostics:** show why a workspace save, replay or capture failed ([3690de8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3690de8b7954a5d2364d5b15cdf377f2a28478f0))
* **diagnostics:** start after a writer was interrupted mid-page instead of failing every launch ([e7597ae](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e7597aeac4b82012e49509c52e508ab274cf370d))
* **diagnostics:** wait for a history page another process holds open instead of failing startup ([835f786](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/835f786fe09cb505eefc32cb98a0b58f22d8225b))
* **entry:** ask about a copy that stops answering its pipe and show every wait for another copy at two seconds ([8504f08](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8504f08e18d4e162afb744756f21dc7ff72ed1e8))
* **entry:** ask about an unresponsive copy instead of failing the second launch ([c3657dc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c3657dcffa3542bed20363681d507f1bbf4c7b60))
* **entry:** ask about another copy only when the probe finds it hung, never after a silent pipe ([d8a39bb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d8a39bb548930d9f2798d93cf061478698a93944))
* **entry:** probe each running copy afresh and let a launch continue when an unresponsive copy exits by itself ([3158e96](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3158e962161bac2eeb87b4f81fed85c375d5d4bc))
* **execution:** an update-attempt channel settles even while its caller holds a pipe buffer ([6a69d87](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6a69d87606713b188f5081d541ae02f2fc540e0f))
* **execution:** keep running coordinators alive when a second launch probes their entry pipe ([a7d7579](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a7d7579ac6ed4f885b9f0bd3af45bc0097b515bf))
* **execution:** observe clocks before native issue fences ([9720938](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/97209386bf89618de0e8f4281328c04eb1c32390))
* **execution:** observe unused process-watch retirement ([dae03b6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dae03b6776370ab19331e3fd80b753b9d619c8de))
* **execution:** release a job's memory before its outcome is visible ([890217c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/890217ccb10a98f29ec3d434446daa44b8abdc05))
* **execution:** report a completion wake as owed only until the observer drains ([8277206](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8277206f070dca1b0484ad7f78c53acaba053e8b))
* **execution:** report async jobs cancelled during their final poll as cancelled ([925ce5c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/925ce5c0b4d14e93d61361c7c31b294ed221509e))
* **execution:** report work that can never fit the memory budget as permanent instead of retrying it forever ([4b3e628](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4b3e628d473976cafe0ad79dedf8d6f9f7a57efb))
* **execution:** retain late lifecycle input through cancellation ([58306df](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/58306df1194d5a6f7de88413103c780bf704721f))
* **execution:** retain worker transport admission through delivery ([58730ee](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/58730eee2ade2b1077ba42a80b2a5d73b9ae9b3b))
* **execution:** wake expired native jobs after interrupted timers ([64f32d3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/64f32d33625462eca10e3c9df6f46a89e6bb77a8))
* **execution:** wake scope observers when unobserved results retire ([a78a457](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a78a4575182615df06d25c06e3f05ac2d3afe3fc))
* **execution:** wake shutdown observers when the last worker returns ([a2974e8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a2974e837e68faa35beb2238da95605065edfb4c))
* **host:** admit finite startup preparation on infrastructure workers ([b536e11](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b536e11bc2233af810ed74f8381f1eb0ea45f49d))
* **host:** bound idle pre-window startup ([e946dbd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e946dbde7c269981fe593daadbd7867864ae0c6f))
* **host:** launch managed ComfyUI and deliver terminal outcomes ([cf804b9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cf804b9558b1f031799501f9c6de1c22ee1a4838))
* **host:** preserve asynchronous lifecycle custody through completion ([4d8027f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4d8027f97d94c0272ecef061aa6f79d2eb2b120e))
* **host:** preserve captured desktop startup and diagnostics ([0569571](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0569571f2069b6e250264b0e7d2c65ba3d7b6772))
* **host:** preserve captured startup and entry transport lifetimes ([a5ccd49](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a5ccd49ce2a154139c63acc0aaa62da21e086d02))
* **host:** preserve cleanup progress during export and shutdown ([f867c09](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f867c09ac30c4066b8e8d62c50997ae1495f24ff))
* **host:** preserve close intent through delayed capture shutdown ([7153f11](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7153f11de69a0c871834745cb81ce4c71e5eeb12))
* **host:** preserve lifecycle ownership through recovery ([0816c61](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0816c61974e94178e41299ed9035f485ee1de091))
* **host:** preserve registered capture and connection cutoffs ([c8e6866](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c8e68667cf24296ecb911d7233d47a04334edbe9))
* **host:** preserve startup control and election ownership ([f0545bb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f0545bba8204a151159c23fccfe258e6ba75ab93))
* **host:** record the Substitute conformance profile on Windows ([8cb8fe8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8cb8fe8066319ba0b789ecd15623dc20ff498b05))
* **host:** recover entry replies and retire failed native channels ([210b17b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/210b17b4a48c1a615c7573f8231bd69d62c06383))
* **host:** retain acquisition cutoffs and backend failure stages ([5d4cd0b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5d4cd0b35214b76d0cb5fbe5de52fc8cedf91b82))
* **host:** retire idle coordinator after authenticated role closure ([e5a5a60](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e5a5a6015f03b9894502cdd8a71698783af9826f))
* **host:** tell a composition-hosted page its output surface is unavailable, not unsupported, before the native surface can answer ([138b247](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/138b247e8987f53fa6c8f73ed7f13ff04be46a41))
* **installation:** accept a trial's health on a slow host instead of failing its first launch after thirty seconds ([735f867](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/735f8679706195611e6c846fc6f161764fa3eadc))
* **installation:** keep fresh host data in the chosen installation ([556064a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/556064aa3fabac498ae3b6944e255db6ff74195f))
* **installation:** provision crash-capture storage under user so an installed host can start ([3bf1fab](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3bf1fab12747688d1f85b4683ea45152965b71cb))
* **installation:** treat a never-recorded import as absent so first-launch migration proceeds ([a7e869a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a7e869a95cf429c8367a9b75626cbc69613641bb))
* **installer:** admit the Windows graphics libraries the native-composition host imports ([5a6fa2f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5a6fa2fa148325333eabd05e1d4feb8866f0abeb))
* **installer:** follow the system light or dark theme in native controls ([912046a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/912046a1e683422039ddf67f532062cb5456819b))
* **launcher:** bound every launch in seconds and always exit ([3d6f2f0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3d6f2f0be7747428273c6747bd09bb5b087a2e36))
* **launcher:** start a fresh installation's first release instead of asking to reinstall ([bd2f2cc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bd2f2cc8921d62b884a78df1490947187f98730e))
* **launcher:** start the accepted release when the installation record is damaged or missing ([f6b6c67](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f6b6c67e66274672cffedc73461df4e96b47de63))
* **launcher:** start the app when a scanner holds the launch pointer or the pointer is damaged ([d17e049](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d17e049714554c14514c72555f39367089ad2a86))
* **lifecycle:** ask a live window to close normally before the coordinator retires it ([766744a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/766744a2fde7c9963b6deb760a4d4f167b8598d6))
* **lifecycle:** complete frontend startup and orderly desktop exit ([a2c8e0e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a2c8e0eb9062052405654688f29e7a58bcb513a3))
* **lifecycle:** complete startup and recovery before retiring owners ([c93b503](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c93b503c012ad146bc315f7084614be4971725d2))
* **lifecycle:** keep managed ComfyUI waiting until ready or exit ([6ead95b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6ead95b74666d1f70fa39b8a547bcc4669e1f0df))
* **lifecycle:** keep recovery and shared output delivery progressing ([89cb3a2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/89cb3a2e2ce0a437fa71b356bb7cddf0c93159c1))
* **lifecycle:** observe delayed profile release before reopening ([1faa181](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1faa1819bb3dcb60032e89305f677c0586231d5c))
* **lifecycle:** release completed session memory before relaunch ([dea5f76](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dea5f76ca45ca8b4cc05a7a490e0136baf1b185f))
* **lifecycle:** retain custody until authenticated Finish completes ([e13faac](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e13faaca586c6834a442dd92b6f6bba2e077d27a))
* **lifecycle:** retain desktop retirement until backend settlement ([65da8eb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/65da8eb94f7d329e2245c5f69033258cb0378044))
* **lifecycle:** retain stopped inspections and expose readiness blockers ([6715d6a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6715d6a8a52008806871f768d7daf79a21ab5183))
* **lifecycle:** retire recovered and shared desktop sessions ([0b0efeb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0b0efeb06f74c1a617977ddabfd3dbca127a4d83))
* **lifecycle:** retire recovered control before closing Root entry ([f672d14](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f672d146b5312afcd9affb2287b1ab6f527c0596))
* **lifecycle:** settle expired startup attempts before retry ([9376513](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9376513abdec6e41cf1501cdb7eb3bf1e0467103))
* **lifecycle:** stabilize frontend startup and desktop retirement ([718b9cc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/718b9cca6f10013fbc4ef70cd2a96174d1d46f36))
* **lifecycle:** wait for complete profile retirement before reopening ([9cc8468](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9cc8468ac0e81214444d789fd8a7349de0b8864e))
* **lifecycle:** wait for retiring profile before reopening ([4b37ebb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4b37ebbc6cfb76aa6f3a6abd2b2acac90797b2fc))
* **localization:** localize installer and native recovery feedback ([c671381](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c6713814c6f996e826579eb4ce2aaf1da1cb0cc4))
* **process:** prevent console windows in owned subprocesses ([9235835](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/92358354318a2f7f6ccdd3afc8d4ed42c119808d))
* **profile:** allow navigation reset after retired launch ([510d250](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/510d2506519c6283ecf9096e765086258d1f12d5))
* **profile:** close rejected acquisition guards without releasing predecessor ([27afac1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/27afac1811ac7c4cc3c7487b355c07f7970afb87))
* **qualification:** let a proof drive the page again after the desktop took the user's profile ([4274ebc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4274ebc16d5fb15a3e6fab251009562766797839))
* **recovery:** retain diagnostic admission through checked retirement ([44bf5f2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/44bf5f211ace2fdd7c256ff906038ff9b37d0a96))
* **recovery:** retire origin readers through repository cleanup ([e90ee9e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e90ee9e0b077f634b7d21f01e4b2e6daf3ba1870))
* **recovery:** stop reads after final subordinate retirement ([b55f706](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b55f70621a184687d62804d0198711e9b3603438))
* **recovery:** validate prepared pipes before restarting ([f5dbae4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f5dbae49242ce8ee2842733b73ef3b9559c1b5e4))
* **release:** run the release manifest producer with its own codec importable ([5217f96](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5217f96fc0cf0fbd2921a773b1a9da3fd0d7f31e))
* **report:** open Export at the user's last export folder or their real Documents ([c6c9935](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c6c9935f83f7e88c82968701a902b505126e6367))
* **report:** paint report and launch-wait dialogs on one opaque surface ([b7f53f8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b7f53f895d8a9f7e338b5ac167db8ac23b3398ad))
* **report:** title the update report's Export dialog and name the file for its update ([65811c1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/65811c1abcd45b7cc152a9e538ef72dc65f6f928))
* **runtime:** preserve final custody receipts during desktop shutdown ([5583cb7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5583cb75b109cee18f7320d1c45f0ea02bf807d5))
* **session:** finish a workspace restore on the tabs Comfy reopened ([7f4b974](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7f4b9747d378bb9a92ad8b6ee395d4845423943d))
* **session:** let canvas startup, input imports, workspace loads and captures finish on slow hosts instead of failing on fixed cutoffs ([b9748fc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b9748fcfc1c862e1e140059cd848be1b3b53d48f))
* **session:** let slow hosts finish canvas presentation, autosave and workspace open without cutoff failures ([713119c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/713119c48c88ec42e66ec45691693aaccfc0a9d6))
* **session:** retain authoritative host identity for restoration ([496f03d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/496f03df6a5cf438e5091ff2480dac6afdf72273))
* **session:** save every workspace checkpoint instead of failing on graph coordinates that lose a bit in JSON ([3312e80](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3312e8036bffa7648716633eab14b37d89dd6614))
* **setup:** accept text field focus changes instead of logging them as unsupported errors ([a7cf589](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a7cf58920f451d1da04fae3dca3e45c3c2a56824))
* **setup:** carry SugarCubes' registry archive in the application package so setup can install it ([959ab1b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/959ab1bcc2c2e9247c4e944490ef89ff93d8fcc8))
* **setup:** let the interactive installer start its worker and admit the signed import ([f55c129](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f55c1292de44e1b97968bafc97d1ca7c96d668db))
* **setup:** report a setup metadata probe that finds no file as an answer, not a warning ([c08357e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c08357e42ea9009b4d059227d96cbc18046d3d64))
* **setup:** say when the SugarCubes already in ComfyUI is older than the application works with ([0e047d7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0e047d7cd580eb94d0cf8f98b00185530a89d16e))
* **shutdown:** wait on real events while closing instead of re-polling owners ([e1d44ba](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e1d44ba3da884a3b96128385214efd05b924d88d))
* **splash:** match native raster pixels and caption dragging ([b72e058](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b72e058db40d04a3cfb807a0595c437d92665c1c))
* **splash:** preserve native control semantics and Windows text ([0307809](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/030780991ae67dae42824dbe120c398db7001f63))
* **splash:** preserve widget paint bounds across locales ([d502b15](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d502b157ab8955ba0a62c1094b8f3d628005fa19))
* **startup:** activate diagnostics and retire failed profile setup ([33a0f7b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/33a0f7bb8fdfaf95a834b8c56efc5cffea9da9dd))
* **startup:** await the original capture cleanup clock ([3940130](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3940130e9bb23664066dca2b40dbfdfaf00807af))
* **startup:** classify a close by the startup phase it begins in ([c937e45](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c937e452ae365916715e001135383a3e5be30d82))
* **startup:** complete frontend handoff within owned memory ([edf5cc6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/edf5cc6845a9205de9ba282cf6bbda3387ec8848))
* **startup:** drain failed attempts and retain native failure evidence ([1da514e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1da514ea014947ca6225c64d80a18b9841cff57b))
* **startup:** fund the launch data the coordinator keeps charged for its whole run ([9c2d304](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9c2d304c5a4dce7d12c8d97997bcdb3fca37d3b4))
* **startup:** hold a close pressed before a failed start has settled ([71ba3c1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/71ba3c12d9017cfe5d90e0e098feb2db645c4b3d))
* **startup:** keep ComfyUI and SugarCubes sources editable ([c670a05](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c670a05a55c561ba8964a89c13da3a49b33dd4d7))
* **startup:** keep queued backend output pending until construction ([5cdebe4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5cdebe451a08f93d440eb4516426ae78a1c8387b))
* **startup:** keep retry controls stable through recovery ([8ffa4d3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8ffa4d375067c19e12224ebd7e93c474441a2902))
* **startup:** keep the window while a SugarCubes update finishes when the user closes it ([bc80485](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bc804854e717c3e8dee61b44fdf5ef4f8abab857))
* **startup:** let a close that waited for a SugarCubes restore leave once the failed start settled ([bd7a92a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bd7a92a90a3eba7355f313e6c6095b174c2957b3))
* **startup:** make startup, interaction, and shutdown reliable ([d61c2d5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d61c2d5c3132ff9128170015aebc0ff2f0299367))
* **startup:** preserve acknowledged output across idle replies ([c7cccff](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c7cccffe52622cb6fab895e5294cae57ea13c87c))
* **startup:** preserve failed attempts and native readiness ([9c417ad](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9c417addb21742e1b508c986b8e6f8753cb655d2))
* **startup:** preserve frontend timeout for failed-attempt recovery ([ad4ea86](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/ad4ea862bd55fba2567a0bf2d2a88fc139bbe734))
* **startup:** preserve pending probes and acquisition custody ([4343f8b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4343f8b289455b89e5e5f5dd6816dab834fd6ebd))
* **startup:** preserve slow frontend and server initialization ([77d9843](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/77d984308ffac396b3235ff7989dcada9910c457))
* **startup:** report a SugarCubes that fails to load instead of waiting forever ([3aa21b4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3aa21b41438d126ad1951366dbc0bc675c25d6ff))
* **startup:** report native entry failures before admission expires ([032fe96](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/032fe96ee5a38fa592afe399a2920c9e807c5028))
* **startup:** report transport failure before preparation timeout ([d635a5c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d635a5c09c9cf8330eab7f0e7022c3947d73c3a5))
* **startup:** reserve the launch environment from the owner's declared peaks so an installed host starts ([8c0712a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8c0712aec8df9217356de2e7c3d29955896450f1))
* **startup:** retain activation outside the native pump stack ([24a6a61](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/24a6a61ba4652fd4e321bc1884d7ed6cca49f0d4))
* **startup:** retain diagnostic writer and profile custody ([2bc1b49](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2bc1b49dbb769a94c006e250cecd6fd1636d6f77))
* **startup:** retire cancelled splash without reporting a crash ([fbbdc50](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fbbdc50e429010e2230662a98f35e07ab0ec13d8))
* **startup:** say SugarCubes is out of date when a start fails with a pack the host cannot update ([7d02ae7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7d02ae7e2c60395e5808ac6c5192de4fe7161beb))
* **storage:** count immutable payload generations ([6267cb7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6267cb7b02d4145fd167d65fadc7aea89bdf5bee))
* **storage:** remove read-only files of an old version and retry a file that refuses deletion ([5de708c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5de708c54dca430d4afa84aa0f1be1a1488ccc7c))
* **storage:** stop indexers and antivirus scanners from making the updater or other storage owners look busy ([5e2c058](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5e2c0581175eee35f7b1f24cfe5c51498686a38b))
* **substitute:** open the page's new-window links without breaking main window construction ([93c4fd7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/93c4fd7575d8eecf0b1d8b0bd8ab37f06a55d256))
* **substitute:** open the page's web links in the browser and offer What's new for SugarCubes updates ([240ba29](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/240ba29fd172a28bdf691ec43f14f6620d9f8a63))
* **substitute:** open the page's web links in the browser and offer What's new for SugarCubes updates ([e23bf94](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e23bf94442fddbb3fe999edf57e07bcfddc5036e))
* **sugarcubes:** cancelling a page that never became ready restores the previous version ([8eb16a2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8eb16a21b3334c517120feae15e543dfdbf096f9))
* **sugarcubes:** put back the previous SugarCubes when the new one keeps ComfyUI from starting ([c56267b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c56267b1d51a2989155ec3bf6d5ccd1344d924de))
* **sugarcubes:** retry waits for the previous SugarCubes version to be put back ([437301a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/437301a001294d47ebf7cc40b64467b2c5196e00))
* **sugarcubes:** say plainly when SugarCubes couldn't load and when the previous version runs ([f19be0c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f19be0cb20ab375c80dbcb0866ac9f7886a17a45))
* **sugarcubes:** say the previous SugarCubes is being put back during cleanup, and drop a stale update line after retry ([08794bf](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/08794bfb15dfbb7dc832ccc9756d85bc9972ff1e))
* **sugarcubes:** tell a restore the user never saw at the next start ([94e2343](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/94e234343e9030e2d897d1cfce07a879dbdb91e3))
* **sugarcubes:** undo an interrupted install before the next start reads SugarCubes ([d4b4100](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d4b410097da3445dbee9e9af664adc3f93f107f5))
* **sugarsubstitute:** declare the canvas viewer unavailable off Windows instead of exiting silently ([23b1971](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/23b1971fa7e31585eb95f81e7d06d448e8c1c83d))
* **supervision:** initialize and retire native resource claims reliably ([6c01216](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6c0121696aca0d19c8c2649c3f616258f0b7646e))
* **supervision:** open record folders reached through 8.3 short names ([57f2a65](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/57f2a6552504c4cdfe9e9f4b05f73b9d4fc67ce2))
* **supervision:** recognise shell entries reached through 8.3 short names ([a8df6e7](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a8df6e748828a50eb99f13f2583a539b0ac81958))
* **supervision:** report an unrunnable launch image as a creation error, never a blocking dialog ([fcb2230](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fcb223021cec66ea48c7c4666cf86f336463e27a))
* **updates:** a prepared update starts offline on its receipt without stalling ordinary restarts ([c5f90b3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/c5f90b3e481004fdb3ed8a58074f72cb0a520243))
* **updates:** add the time to a saved update report's name so two saves on one day never collide ([9d44ff5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9d44ff5c2c53a9788dafcbb984f52778c2daf3ad))
* **updates:** carry the root and metadata version floors into trust set up again ([d4722e9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d4722e9c29ea74e38c000e33388fc90123790df2))
* **updates:** check free disk space before an update downloads or stages, and report a full disk plainly ([0c10a02](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0c10a026907673713740a11fb375979fcc22e8d8))
* **updates:** check update storage again once a reset holds the selection writer ([924b32d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/924b32d9aac07acd57c2375c56887d9188d07c85))
* **updates:** count a new version whose window ends on its own as a failed start, and settle it at once when Windows ends the session ([5612a8d](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5612a8d5dba173d5d599f50e2466f116c59c6777))
* **updates:** end an update check that does not finish within two minutes ([6a05492](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6a054928727f81ab0fe258bafab8d10dfb1ef928))
* **updates:** finish merging protected update storage with the update status changes ([3ff397b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3ff397bdbc343568813f69c919cc110cfed85b8a))
* **updates:** keep "Updating to version X…" on screen until the restarted copy shows ([8294e0b](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8294e0b561d2bfd86e3d3ba51124357322c9abcf))
* **updates:** keep "Updating to version X…" on screen until the restarted copy shows ([244c200](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/244c2000ee4880f9bf3afed38fbd68d85a5f790f))
* **updates:** keep a release that was never proven bad, and never let accepting it close the app ([09ea12a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/09ea12ab22548c7a3a3697beced576a01c5ef087))
* **updates:** keep a restart that waits for the workflow through a short loss of the queue connection ([6a3d8eb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6a3d8ebfd94b9a2e25de05c47e8999d69a820961))
* **updates:** keep paths with spaces, addresses and credentials out of update reports ([bbbe661](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bbbe661402b08395ef6879df4f5cdfd9359e0f12))
* **updates:** keep starting the previous release while an update is in progress or briefly held by antivirus ([8ff2b22](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8ff2b22a48f7b80971a54c23e31ae3b674b75e24))
* **updates:** keep the updater's downgrade floor when a record of it is lost ([d5ecad0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d5ecad096a5491af7271c6976845337a8fbe3027))
* **updates:** keep the Updates entry for SugarCubes pages that speak updates version 1 ([b765373](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b765373d5329e6c7610e5adcfc7fca57e341cc8c))
* **updates:** keep trusting app storage after a permission tool rewrites the same access ([0f9da52](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0f9da522baf563d17f265431dea11877c123ba17))
* **updates:** keep update trust readable while an update is staged, and refuse it if signing authority changes meanwhile ([28a3e78](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/28a3e781fb768dd9b34082939c6f1372b8496873))
* **updates:** let "Restart to apply" complete its close and relaunch ([811f548](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/811f548e66adfd17c5c11a7544a07eb83b73af18))
* **updates:** let a close wait for a running SugarCubes install or restore ([7e84bdd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7e84bdd7121a89e377dc025aa1cfc3ccfe5ea455))
* **updates:** let the update check open its result channel instead of failing at once ([467d476](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/467d476b876c972f6f36d28c596b5d8fc9595091))
* **updates:** let the update helper open its side of the result channel ([6a1a8ca](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6a1a8cabcdad8fb685df1015eeab556556dd0753))
* **updates:** name the product on each Updates line and say in plain words why SugarCubes was put back ([92f3e22](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/92f3e22c59a739f215074949a08c808ffd68bc4b))
* **updates:** never close a window the user has seen, and read the update record on every run ([4bc8d10](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4bc8d10a8aa1b782991ac984d29a4ff45fa9d5b0))
* **updates:** never lose the app to a SugarCubes update during an application restart ([a6107f2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a6107f232d8805dfed43b3bec367fde26bbe1199))
* **updates:** paint the whole "Updating to version X…" notice window ([1889a06](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1889a064874f88c42c6b5514f2e8de6a6e1cad36))
* **updates:** pass clippy and build update report export only where a host composes it ([8bfda98](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8bfda98b38dd1e44c8c90d9baa9a8b9e75d8bc72))
* **updates:** prepare an update while the app runs when its launcher changed ([d020df6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/d020df62ee905a02345eddd309e74966684479ec))
* **updates:** protect set-aside update storage and never run out of folder names ([0a9e839](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0a9e839b47b2574069f3de5f9240923d989d0794))
* **updates:** protect update storage again in place when it only inherits permissions again ([bad50d0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/bad50d093fccd62bddf6f4bef2f8b5799e060a83))
* **updates:** publish a new launcher at the next start with no copy running ([0bc7df4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/0bc7df40947fa8defe5741afc1cb7798e6fac17f))
* **updates:** reclaim every interrupted update write so failed updates never grow disk use ([3e43a9a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3e43a9a5a9bdb77e30bf3c928c1f30ca6465eff8))
* **updates:** refuse an update engine from the other side of the attempt-channel change ([008ae5e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/008ae5e96a8064d13f6ed3efa9ecf95e556964fe))
* **updates:** refuse launcher, application and updater-probe peers from before signed release labels ([846a5f1](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/846a5f10b9f0fb1c74c4b5d411c66393dd74c662))
* **updates:** relaunch after "Restart to apply" again ([8d605aa](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/8d605aa9fc3f950f76b6f202b370915f444ca98a))
* **updates:** remove an old version's update receipt when the version is retired ([7e77ca8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7e77ca8bb3b75e23a3487c71a1c6cf2a958996ba))
* **updates:** report a check that reached its limit at once, and wait for memory at startup ([f5f2928](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f5f2928d7b0295c66b2631c51f0c5b559eed9187))
* **updates:** report a SugarCubes update that finished while the app closed as installed ([dcd471e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dcd471e5150fdaa3c77c99bb677c3653a33fbcc3))
* **updates:** restart into a prepared update through the stable entry, and read the record from the installation root ([2f7ff31](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2f7ff317cd028e17fc76c95a00296f9b09cbeada))
* **updates:** restart into an update by closing the never-shown window itself, showing "Updating to version X" ([29c2fc6](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/29c2fc6e2f429655b7d81fc2d02b59a820c69992))
* **updates:** restart into an update only after every window has confirmed it is holding the splash ([661b6ba](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/661b6ba9413a444acb75b8115cd4aaca5cdd59ed))
* **updates:** restore a SugarCubes update whose page fails before it loads again ([6449163](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/644916333617403a27d6b1f56fefe9c37dbd5374))
* **updates:** restore a SugarCubes update whose page never loads, and show the SugarCubes update in the window ([cef252f](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cef252f0cc5cb713117355f0f93caa3ca8d4f681))
* **updates:** save the update report under a plain title and a name for its product and date ([3e57dcf](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3e57dcfba65570c51590577dbe0869b3e4ca4df9))
* **updates:** say "Updating to version X" on the launcher's notice while it starts a prepared update ([b80d1b0](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b80d1b0b69a31874ba80b0504a9cb776869db784))
* **updates:** say nothing about an update on a fresh installation's first start ([f2c1a7e](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f2c1a7edf93eeee21083121ddc866cefc164ff1e))
* **updates:** say when a deferred launcher replacement happens ([1291896](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/129189692818e91c76fb3ef47f2c9efaba457272))
* **updates:** set aside update storage another program made unsafe and set updates up again ([5d953bb](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/5d953bb1a688aa76e3af487e5aae2019fc476680))
* **updates:** show "Updating to version X…" through a user-requested restart ([4e667d9](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/4e667d9f460382e79407450e4816b5a9500bdfaf))
* **updates:** show the version actually running in SugarCubes' Updates entry ([68ae313](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/68ae313e5ee02a93dd1fa253fb1d7493f5de01e0))
* **updates:** stage fresh update trust before setting storage aside, and finish an interrupted reset ([1950771](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1950771145fb016ebe5390ce0f1261c70f8455b8))
* **updates:** start a reset's application floor at the running release's archive digest ([e7e1058](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e7e1058f27dbab3e3e25f9edcea51743c2032b6b))
* **updates:** start a reset's release history at everything the installation already holds ([91985a4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/91985a41da6f44c4c01f5e0e26579c5ac0ee5784))
* **updates:** start a reset's updater floor at the highest updater the installation accepted ([7d822b4](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7d822b497ebcf30802b1aa5fa8890ff8713343f3))
* **updates:** stop indexers and antivirus scanners from blocking an update's first start, and end an updated release that never takes over ([e645ccc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/e645ccc3d7ccfd246cf1f2292934c7bbe26c05d5))
* **updates:** treat a desktop that closes for a session end as a deliberate close whichever signal arrives first ([abd886c](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/abd886ce55972ce7e8034004d20bbb915eae8f4c))
* **updates:** wait out short selection and trust locks instead of failing a second launch ([fca0bb2](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/fca0bb2e5763482a49a3f7457d4a3ea9df2b37b8))
* **verification:** reject cached executables from another checkout ([688f766](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/688f7666111ea50ded2f45cc85957d16939bbd8a))
* **verification:** reject cached executables from another checkout ([275c7d8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/275c7d8dc8be5718f1adc4858eec78ecb7d04202))
* **windows:** prepare hidden splash before checked native exposure ([cbf5208](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/cbf52080f07896bf8a651f5259c8f5018631e60d))
* **windows:** restore native startup and integrated titlebar presentation ([68d2bfc](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/68d2bfc742d8969f8b8c4cecd4368cb97b7dbcf3))
* **workspace:** close at once when no final capture can come ([3a566ca](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3a566cac16c68b80168247674257579e45edffe5))
* **xtask:** stop treating shell file dialog settings as filesystem access ([7959204](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/7959204e2d1269ea17cb7044b5ff0fb78a63bb9d))

### Performance Improvements

* **canvas:** act on canvas surface operations as soon as they arrive ([6fe2674](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6fe2674076162a87427d3e39daa07d9d5b2c17e1))
* **canvas:** fill CPU canvas frames across bounded helper threads ([b596159](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b596159400fc41a428a29597515e08a4b97a150b))
* **canvas:** keep a single large soft brush sample within one frame ([b9677a5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/b9677a50bd3bc33538f4f8f58c5345330b7dc625))
* **canvas:** keep parked GPU outputs within the device's video memory budget ([6ccdc85](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/6ccdc855bf61292d61d6486d9fefa66a4b7580d7))
* **canvas:** pace the embedded canvas to the display and admit frames at once ([1e99886](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/1e998866b74e1ca8ec65756c68a4f758c41b49bf))
* **canvas:** reuse a bounded set of large brush ring cursors ([10790b5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/10790b53cd9480080f1f4b2ab38ddb79b4f19188))
* **canvas:** reuse canonical tiles during CPU viewport preparation ([223fb08](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/223fb08b72d77be0a19f7d8f980588200fe0b107))
* **canvas:** reuse ready pyramid levels while preserving finer detail ([522c4e5](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/522c4e5980477f15cb16282fe6160a3dd5b93a27))
* **canvas:** size retained outputs from system memory pressure ([a785627](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/a785627666a26ffcf3e15596c96fd3c45e25bb64))
* **canvas:** stop the outgoing output's work when switching back to a shown one ([becfd42](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/becfd428916accb06fd06393f0c1ac2a8bde2643))
* **canvas:** switch back to a shown output instantly at full quality ([800c1ed](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/800c1ed6b39fdb2d19428ff9af300bbbf25830a3))
* **startup:** verify frontend assets in bounded cohorts ([9d5b313](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/9d5b313d0b69b2a8c7ad6cec289f8f02ea00be9e))
* **sugarcubes:** install a SugarCubes update in seconds instead of a minute or more ([19ecf02](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/19ecf022cc27a3ebf474c76b77de85ccabcbb131))
* **sugarcubes:** put the previous SugarCubes version back in seconds ([dd18db8](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dd18db809ddf0538f63c5a07b19231929733a2f1))

### Reverts

* hold back opening page links in the browser until it no longer breaks the main window ([dd2b358](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dd2b35857c9c5a0dde3236d5a0da7a9aa8f45ee8))

### Miscellaneous Chores

* **integration:** compose verified canvas and restore runtime owners ([3013716](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/30137167e6145a0d0aa13bdbafd8982cb3923bf1))

### Code Refactoring

* **cache:** centralize provisioning download custody ([3832c4a](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/3832c4aa278ddf7691e3ac231e13a8ba998cf4ae))
* **presentation:** prepare admitted frames outside native callbacks ([f2a3bbd](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/f2a3bbd144c6e0e99f88ddf7e972239d6cc1baec))
* **storage:** enforce controlled filesystem ownership ([dbe9e85](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/dbe9e859cd9b0b18ab652fcdd9b10525605a013d))

### Tests

* **qualification:** record bounded native startup phases ([2ef1da3](https://github.com/Artificial-Sweetener/SugarSubstitute-Rust/commit/2ef1da31fa8f11d269af21c565fc79906d75c8b4))
