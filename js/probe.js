/* AR PERIO — probe.js */
/**
 * AR PERIO — Sonda periodontal virtual Carolina del Norte (UNC-15).
 *
 * Hoja delgada (Ø ≈ 0.5 mm) calibrada a 15 mm: marca fina en cada mm y
 * bandas negras gruesas en 5, 10 y 15 mm. Codo suave hacia un vástago
 * cónico contra-angulado y mango de acero redondo (Ø 6 mm) con estrías.
 * El grupo se posiciona con el ORIGEN EN LA PUNTA y la hoja hacia +Y;
 * el codo se dobla hacia +Z local (el controlador lo orienta hacia afuera).
 */
function buildProbe() {
    const group = new THREE.Group();
    const steel = new THREE.MeshPhysicalMaterial({
        color: "#cfd4d8",
        metalness: 1.0,
        roughness: 0.22,
        clearcoat: 0.25,
        clearcoatRoughness: 0.25,
        envMapIntensity: 1.5,
    });
    const satin = new THREE.MeshPhysicalMaterial({
        color: "#bfc5ca",
        metalness: 1.0,
        roughness: 0.38,
        envMapIntensity: 1.3,
    });
    const markMat = new THREE.MeshStandardMaterial({ color: "#16191b", metalness: 0.2, roughness: 0.55 });
    const blackMat = new THREE.MeshStandardMaterial({ color: "#050607", metalness: 0.15, roughness: 0.6 });

    /* ----- Hoja calibrada (0 → 16.3 mm) ----- */
    const BLADE = 16.3;
    const rAt = (y) => 0.25 + 0.07 * (y / BLADE); // cónica suave
    const blade = new THREE.Mesh(new THREE.CylinderGeometry(rAt(BLADE), 0.25, BLADE, 24, 1), steel);
    blade.position.y = BLADE / 2;
    group.add(blade);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.25, 20, 14), steel); // punta roma
    group.add(tip);
    for (let mm = 1; mm <= 15; mm++) {
        const major = mm % 5 === 0;
        const r = rAt(mm);
        const band = major
            ? new THREE.Mesh(new THREE.CylinderGeometry(r + 0.012, r + 0.012, 0.55, 24, 1, true), blackMat)
            : new THREE.Mesh(new THREE.CylinderGeometry(r + 0.008, r + 0.008, 0.16, 20, 1, true), markMat);
        band.position.y = mm;
        group.add(band);
    }

    /* ----- Codo suave (curva) ----- */
    const BEND = THREE.MathUtils.degToRad(48);
    const p0 = new THREE.Vector3(0, BLADE - 0.2, 0);
    const p1 = new THREE.Vector3(0, BLADE + 2.4, 0);
    const p2 = p1.clone().add(new THREE.Vector3(0, Math.cos(BEND), Math.sin(BEND)).multiplyScalar(2.6));
    const elbow = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(p0, p1, p2), 24, rAt(BLADE), 16, false),
        steel);
    group.add(elbow);

    /* ----- Vástago + mango (sistema local inclinado) ----- */
    const upper = new THREE.Group();
    upper.position.copy(p2);
    upper.rotation.x = BEND; // +Y local → inclinado hacia +Z
    group.add(upper);
    // Perfil de revolución: vástago cónico → collar → mango Ø 6 mm → remate
    const prof = [
        [0.32, 0], [0.42, 3], [0.62, 8], [0.95, 13], [1.4, 16], [2.1, 18.2], [2.75, 20.5],
        [2.95, 23], [3.0, 26], [3.0, 52], [2.95, 58], [2.7, 62], [2.0, 63.8], [0.9, 64.5], [0, 64.7],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), steel);
    upper.add(body);
    // Estrías (zona de agarre)
    for (let i = 0; i < 14; i++) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(3.015, 0.13, 8, 40), satin);
        rib.rotation.x = Math.PI / 2;
        rib.position.y = 27.5 + i * 1.5;
        upper.add(rib);
    }
    for (let i = 0; i < 6; i++) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(3.015, 0.1, 8, 40), satin);
        rib.rotation.x = Math.PI / 2;
        rib.position.y = 51 - i * 1.2;
        upper.add(rib);
    }

    group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = false;
        }
    });

    // Volúmenes invisibles de agarre (más generosos que la geometría real)
    const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const tipHit = new THREE.Mesh(new THREE.SphereGeometry(2.6, 12, 8), ghost);
    tipHit.position.y = 1.2;
    group.add(tipHit);
    const handleHit = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 46, 10), ghost);
    handleHit.position.y = 38;
    upper.add(handleHit);
    return { group, tipHit, handleHit, tipSegment: 5.5 };
}
