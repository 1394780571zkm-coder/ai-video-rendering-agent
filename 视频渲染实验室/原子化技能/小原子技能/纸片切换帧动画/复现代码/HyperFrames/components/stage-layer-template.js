(() => {
  "use strict";

  const CHANNELS = Object.freeze(["entrance", "idle", "emphasis"]);

  function element(tag, className, id) {
    const node = document.createElement(tag);
    node.className = className;
    if (id) node.id = id;
    return node;
  }

  function setPivot(node, pivot, canvas) {
    node.style.transformOrigin = `${pivot[0] * canvas.width}px ${pivot[1] * canvas.height}px`;
  }

  function mountEntity(parent, item, group, canvas) {
    const root = element("div", `stage-entity stage-entity-${group}`, `entity-${item.id}`);
    root.dataset.entityId = item.id;
    root.dataset.masterRegistered = "true";
    root.style.zIndex = String(item.z);
    setPivot(root, item.pivot, canvas);

    let cursor = root;
    const channels = {};
    CHANNELS.forEach((channel) => {
      const wrapper = element("div", `entity-channel entity-channel-${channel}`, `${item.id}-${channel}`);
      setPivot(wrapper, item.pivot, canvas);
      cursor.appendChild(wrapper);
      cursor = wrapper;
      channels[channel] = wrapper;
    });

    const states = item.states && item.states.length
      ? item.states
      : [{ id: "base", label: item.label, src: item.src }];
    const stateNodes = {};
    const initialState = item.initialState || states[0].id;
    states.forEach((state) => {
      const slot = element("div", "entity-state", `${item.id}-state-${state.id}`);
      slot.dataset.stateId = state.id;
      const initiallyVisible = state.id === initialState;
      slot.style.opacity = initiallyVisible ? "1" : "0";
      slot.style.visibility = initiallyVisible ? "visible" : "hidden";
      const image = element("img", "registered-layer-image");
      image.src = state.src;
      image.alt = state.label || item.label || "";
      image.width = canvas.width;
      image.height = canvas.height;
      image.draggable = false;
      slot.appendChild(image);
      cursor.appendChild(slot);
      stateNodes[state.id] = slot;
    });

    const transitionHost = element("div", "entity-transition-host", `${item.id}-transition-host`);
    cursor.appendChild(transitionHost);
    parent.appendChild(root);

    return Object.freeze({
      id: item.id,
      item,
      root,
      channels: Object.freeze(channels),
      states: Object.freeze(stateNodes),
      transitionHost,
    });
  }

  function mount(world, scene, canvas, effectsLayer) {
    const background = element("img", "registered-layer-image stage-background", "stage-background");
    background.src = scene.background.src;
    background.alt = scene.background.label || "";
    background.width = canvas.width;
    background.height = canvas.height;
    background.style.zIndex = String(scene.background.z);
    background.draggable = false;
    world.appendChild(background);

    const entities = {};
    const groups = [
      ["rear", scene.rear || []],
      ["actor", scene.actors || []],
      ["prop", scene.props || []],
      ["foreground", scene.foreground || []],
    ];
    groups
      .flatMap(([group, items]) => items.map((item) => ({ group, item })))
      .sort((a, b) => a.item.z - b.item.z)
      .forEach(({ group, item }) => {
        entities[item.id] = mountEntity(world, item, group, canvas);
      });

    return Object.freeze({
      scene,
      canvas,
      world,
      effectsLayer,
      background,
      entities: Object.freeze(entities),
    });
  }

  window.StageLayerTemplate = Object.freeze({ mount });
})();
