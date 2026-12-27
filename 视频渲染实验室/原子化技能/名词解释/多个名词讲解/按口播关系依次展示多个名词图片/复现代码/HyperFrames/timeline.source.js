      const variables = window.__hyperframes?.getVariables?.() || {};
      const variableSources = {
        "#image-yuan": variables.term1Image,
        "#image-rice": variables.term2Image,
        "#image-research": variables.term3Image,
        "#image-experiment": variables.term4Image,
        "#image-challenge": variables.term5Image,
        "#image-yield": variables.term6Image,
        "#image-security": variables.term7Image,
        "#image-world": variables.term8Image,
      };
      for (const [selector, source] of Object.entries(variableSources)) {
        if (source) document.querySelector(selector).src = source;
      }

      const tl = gsap.timeline({ paused: true });

      const enterCard = (selector, at, from, to, duration = 0.68) => {
        tl.fromTo(
          selector,
          {
            xPercent: -50,
            yPercent: -50,
            opacity: 0,
            scale: 0.48,
            x: 0,
            y: 20,
            rotation: 0,
            ...from,
          },
          {
            xPercent: -50,
            yPercent: -50,
            opacity: 1,
            scale: 1,
            x: 0,
            y: 0,
            rotation: 0,
            duration,
            ease: "power3.out",
            immediateRender: false,
            ...to,
          },
          at,
        );
      };

      const showWord = (selector, at, until) => {
        tl.fromTo(
          selector,
          { xPercent: -50, yPercent: -50, opacity: 0, y: 18, scale: 0.97 },
          {
            xPercent: -50,
            yPercent: -50,
            opacity: 0.13,
            y: 0,
            scale: 1,
            duration: 0.48,
            ease: "power2.out",
            immediateRender: false,
          },
          at,
        );
        tl.to(selector, { opacity: 0, y: -14, duration: 0.34, ease: "power2.in" }, until);
      };

      const addFloat = (selector, start, end, amplitude = 6, direction = -1) => {
        const duration = end - start;
        const cycles = Math.max(1, Math.round(duration / 2.4));
        const halfCycle = duration / (cycles * 2);
        tl.fromTo(
          selector,
          { y: 0 },
          {
            y: direction * amplitude,
            duration: halfCycle,
            repeat: cycles * 2 - 1,
            yoyo: true,
            ease: "sine.inOut",
            immediateRender: false,
          },
          start,
        );
      };

      tl.fromTo(
        "#edge-rule",
        { scaleX: 0, opacity: 0 },
        { scaleX: 1, opacity: 1, duration: 0.8, ease: "power3.out" },
        0.05,
      );
      tl.fromTo(
        ".corner-mark",
        { opacity: 0, scale: 0.72 },
        { opacity: 1, scale: 1, duration: 0.52, stagger: 0.06, ease: "power2.out" },
        0.12,
      );
      tl.fromTo(
        "#paper-disc-a",
        { x: -20, y: 10, rotation: -7 },
        { x: 46, y: -18, rotation: 6, duration: 21, ease: "none" },
        0,
      );
      tl.fromTo(
        "#paper-disc-b",
        { x: 28, y: -8, rotation: 6 },
        { x: -38, y: 22, rotation: -5, duration: 21, ease: "none" },
        0,
      );

      showWord("#word-1", 0.26, 4.18);
      enterCard("#noun-yuan", 0.42, { y: 34 }, { x: -10, y: 0, scale: 1.1 }, 0.72);
      enterCard(
        "#noun-rice",
        1.18,
        { x: 0, y: 10, scale: 0.34 },
        { x: 145, y: -42, scale: 0.78 },
        0.78,
      );
      enterCard(
        "#noun-research",
        2.24,
        { x: 0, y: 10, scale: 0.34 },
        { x: -145, y: -42, scale: 0.78 },
        0.76,
      );
      tl.to("#noun-yuan", { x: -880, opacity: 0, scale: 0.82, duration: 0.58, ease: "power2.in" }, 4.18);
      tl.to("#noun-rice", { x: -980, opacity: 0, scale: 0.72, duration: 0.6, ease: "power2.in" }, 4.2);
      tl.to(
        "#noun-research",
        { x: -300, y: 0, scale: 0.94, duration: 0.66, ease: "power3.out" },
        4.28,
      );
      showWord("#word-2", 4.34, 6.7);
      enterCard(
        "#noun-experiment",
        4.48,
        { x: 20, y: 20, scale: 0.5 },
        { x: 302, y: 0, scale: 0.94 },
        0.74,
      );
      tl.to("#noun-research", { x: -880, opacity: 0, scale: 0.74, duration: 0.56, ease: "power2.in" }, 6.72);
      tl.to("#noun-experiment", { x: -292, y: 0, scale: 0.94, duration: 0.64, ease: "power3.out" }, 6.8);
      showWord("#word-3", 6.82, 9.46);
      enterCard(
        "#noun-challenge",
        7.02,
        { x: 70, y: 20, scale: 0.5 },
        { x: 294, y: 0, scale: 0.94 },
        0.72,
      );
      const displacement = { p: 0 };
      const breakthroughGroup = document.getElementById("group-breakthrough");
      const yieldCard = document.getElementById("noun-yield");
      tl.to(
        displacement,
        {
          p: 1,
          duration: 0.92,
          ease: "power3.out",
          onUpdate: () => {
            const victimP = Math.min(1, displacement.p / 0.48);
            gsap.set(breakthroughGroup, {
              x: -1040 * victimP,
              opacity: 1 - victimP,
            });
            gsap.set(yieldCard, {
              xPercent: -50,
              yPercent: -50,
              x: 1120 * (1 - displacement.p),
              y: 0,
              scale: 0.7 + 0.3 * displacement.p,
              opacity: Math.min(1, displacement.p * 4.5),
            });
          },
        },
        9.56,
      );
      showWord("#word-4", 9.58, 12.12);

      tl.to("#noun-yield", { x: -312, scale: 0.92, duration: 0.72, ease: "power3.out" }, 12.2);
      showWord("#word-5", 12.2, 15.12);
      enterCard(
        "#noun-security",
        12.42,
        { x: 30, y: 14, scale: 0.5 },
        { x: 312, y: 0, scale: 0.92 },
        0.72,
      );
      tl.fromTo(
        "#relation-line",
        { xPercent: -50, yPercent: -50, opacity: 0, scaleX: 0 },
        {
          xPercent: -50,
          yPercent: -50,
          opacity: 1,
          scaleX: 1,
          duration: 0.56,
          ease: "power2.out",
          immediateRender: false,
        },
        13.0,
      );

      tl.to("#noun-yield", { x: -920, opacity: 0, scale: 0.72, duration: 0.58, ease: "power2.in" }, 15.18);
      tl.to("#relation-line", { opacity: 0, scaleX: 0.2, duration: 0.3, ease: "power2.in" }, 15.16);
      tl.to("#noun-security", { x: -304, scale: 0.92, duration: 0.7, ease: "power3.out" }, 15.26);
      showWord("#word-6", 15.24, 19.18);
      enterCard(
        "#noun-world",
        15.5,
        { x: 36, y: 14, scale: 0.52 },
        { x: 304, y: 0, scale: 0.92 },
        0.74,
      );
      tl.to(
        "#relation-line",
        { opacity: 1, scaleX: 1, duration: 0.5, ease: "power2.out" },
        16.16,
      );
      showWord("#word-7", 19.14, 20.96);
      tl.to(
        ["#noun-security", "#noun-world"],
        { y: -18, scale: 0.9, duration: 0.62, ease: "power2.out" },
        19.22,
      );
      tl.to("#relation-line", { scaleX: 1.08, duration: 0.38, ease: "power2.out" }, 19.3);
      tl.to("#relation-line", { scaleX: 1, duration: 0.42, ease: "power2.inOut" }, 19.68);

      addFloat("#float-yuan", 1.16, 4.16, 7, -1);
      addFloat("#float-rice", 1.98, 4.18, 6, 1);
      addFloat("#float-research", 3.02, 6.68, 6, -1);
      addFloat("#float-experiment", 5.24, 9.52, 6, 1);
      addFloat("#float-challenge", 7.76, 9.52, 6, -1);
      addFloat("#float-yield", 10.5, 15.14, 7, -1);
      tl.fromTo(
        "#float-security",
        { y: 0 },
        {
          y: -6,
          duration: 1.3066666667,
          repeat: 5,
          yoyo: true,
          ease: "sine.inOut",
          immediateRender: false,
        },
        13.16,
      );
      tl.fromTo(
        "#float-world",
        { y: 0 },
        {
          y: 6,
          duration: 1.185,
          repeat: 3,
          yoyo: true,
          ease: "sine.inOut",
          immediateRender: false,
        },
        16.26,
      );

      window.__timelines = window.__timelines || {};
      window.__timelines["noun-sequence-main"] = tl;
