// Initialize map centered on India-Bangladesh border region
const map = L.map('map').setView([24.5, 90.5], 7);

// Add OpenStreetMap tiles with dark theme
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: ' OpenStreetMap contributors',
    className: 'map-tiles'
}).addTo(map);

// Reposition Leaflet attribution control
map.attributionControl.setPosition('bottomleft');

// Real India-Bangladesh border coordinates (approximate)
const realBorderLine = [
    [26.8, 88.4], [26.7, 88.6], [26.5, 88.8], [26.3, 89.0], [26.1, 89.2],
    [25.9, 89.4], [25.7, 89.6], [25.5, 89.8], [25.3, 90.0], [25.1, 90.2],
    [24.9, 90.4], [24.7, 90.6], [24.5, 90.8], [24.3, 91.0], [24.1, 91.2],
    [23.9, 91.4], [23.7, 91.6], [23.5, 91.8], [23.3, 92.0], [23.1, 92.2],
    [22.9, 92.4], [22.7, 92.6], [22.5, 92.8], [22.3, 93.0], [22.1, 93.2]
];

// Create visible border reference line
// Keep border polyline for snapping but hide it visually
const borderPolyline = L.polyline(realBorderLine, {
    color: '#ff0000',
    weight: 0,
    opacity: 0,
    dashArray: null,
    className: 'border-line'




    
}).addTo(map);

// Border snapping configuration
const SNAP_DISTANCE = 2000; // 2km in meters
const STRIP_WIDTH = 0.02; // Default strip width in degrees

// Remove hardcoded zones; use dynamicZones only
const zones = {};

let zonePolygons = {};
let assetMarkers = [];
let activeAlerts = [];
let alertCounter = 0;
let dispatchedUAVs = new Set();
let animatedMarkers = [];
let uavMissions = new Map(); // Track active UAV missions with ETA
let pidDetectionTimers = new Map(); // Track PID detection confirmation timers

// Zone drawing and editing functionality
let drawControl;
let drawnItems;
let isEditMode = false;
let customZoneCounter = 0;
let assetCounter = { pid: 0, uav: 0, cam: 0 };
const zoneColors = ['#e67e22', '#1abc9c', '#e91e63', '#ff5722', '#795548', '#607d8b', '#ff9800'];
const assetColors = { pid: '#007aff', uav: '#ff9500', cam: '#30d158' };

// Initialize drawing layer (used to collect dynamic shapes/assets)
drawnItems = new L.FeatureGroup();
map.addLayer(drawnItems);

// Dynamic asset placement arrays
let dynamicAssets = [];
let dynamicZones = {};

// No pre-created zone polygons (user will draw them)

// --- Persistence for dynamic zones ---
const ZONES_STORAGE_KEY = 'sky_sentinel_zones_v1';
const ASSETS_STORAGE_KEY = 'sky_sentinel_assets_v1';

function saveZonesToStorage() {
    try {
        const data = Object.entries(dynamicZones).map(([id, z]) => ({
            id,
            name: z.name,
            type: z.type,
            color: z.color || null,
            distanceFromBorder: z.distanceFromBorder || null,
            coordinates: z.layer.getLatLngs()[0]?.map(ll => [ll.lat, ll.lng]) || z.coordinates || []
        }));
        localStorage.setItem(ZONES_STORAGE_KEY, JSON.stringify(data));
    } catch(e) {
        console.error('Failed to save zones:', e);
    }
}

function loadZonesFromStorage() {
    try {
        const raw = localStorage.getItem(ZONES_STORAGE_KEY);
        if (!raw) return;
        const list = JSON.parse(raw);
        if (!Array.isArray(list)) return;

        let maxIndex = 0;
        list.forEach(item => {
            if (!item.coordinates || item.coordinates.length < 3) return;
            const style = item.type === 'border-aligned'
                ? { color: '#00ff00', fillColor: '#00ff00', fillOpacity: 0.3, weight: 2, className: 'border-aligned-zone' }
                : { color: item.color || zoneColors[customZoneCounter % zoneColors.length], fillColor: item.color || zoneColors[customZoneCounter % zoneColors.length], fillOpacity: 0.2, weight: 2 };

            const layer = L.polygon(item.coordinates, style);

            const popupHtml = item.type === 'border-aligned'
                ? createBorderZonePopup(item.id, item.name, item.distanceFromBorder || 0)
                : createCustomZonePopup(item.id, item.name, style.color, item.distanceFromBorder || 0);
            layer.bindPopup(popupHtml);

            dynamicZones[item.id] = {
                name: item.name,
                layer,
                coordinates: item.coordinates,
                type: item.type,
                color: style.color,
                distanceFromBorder: item.distanceFromBorder || 0
            };

            drawnItems.addLayer(layer);
            addCustomZoneButton(item.id, item.name);

            // Track max numeric suffix to keep counter in sync
            const m = String(item.id).match(/-(\d+)$/);
            if (m) {
                const n = parseInt(m[1], 10);
                if (!isNaN(n) && n > maxIndex) maxIndex = n;
            }
        });
        if (maxIndex > customZoneCounter) customZoneCounter = maxIndex;
    } catch(e) {
        console.error('Failed to load zones:', e);
    }
}

function saveAssetsToStorage() {
    try {
        const data = dynamicAssets.map(asset => ({
            id: asset.id,
            type: asset.type,
            position: asset.position
        }));
        localStorage.setItem(ASSETS_STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
        console.error('Failed to save assets:', e);
    }
}

function loadAssetsFromStorage() {
    try {
        const raw = localStorage.getItem(ASSETS_STORAGE_KEY);
        if (!raw) return;
        const list = JSON.parse(raw);
        if (!Array.isArray(list)) return;

        list.forEach(item => {
            if (!item.position) return;
            const center = L.latLng(item.position.lat, item.position.lng);
            let layer;

            if (item.type === 'pid') {
                layer = L.circleMarker(center);
                handlePIDPlacement(layer, center, item.id); 
            } else {
                layer = L.marker(center);
                handleAssetPlacement(layer, center, item.type, item.id);
            }
        });

    } catch (e) {
        console.error('Failed to load assets:', e);
    }
}

// Generate realistic asset positions within each zone
function generateAssetPositions() { /* no-op: assets are user-placed dynamically */ }

// Handle asset placement - moved outside initializeGeomanControls for global access
function handleAssetPlacement(layer, center, assetType, existingId = null) {
    let type, icon, color;

    switch(assetType) {
        case 'uav':
            type = 'uav';
            // UAV uses a fighter jet Font Awesome icon
            layer.setIcon(L.divIcon({
                html: '<i class="fa-solid fa-fighter-jet" style="color:#ff9500; font-size:20px;"></i>',
                iconSize: [24, 24],
                className: 'uav-marker dynamic-asset',
                iconAnchor: [12, 12]
            }));
            break;

        case 'cam':
        default:
            type = 'cam';
            // Cable Cam uses a satellite dish icon
            layer.setIcon(L.divIcon({
                html: '<i class="fa-solid fa-satellite-dish" style="color:#30d158; font-size:20px;"></i>',
                iconSize: [24, 24],
                className: 'cam-marker dynamic-asset',
                iconAnchor: [12, 12]
            }));
            break;
    }

    const assetId = existingId || `${type.toUpperCase()}-${String(++assetCounter[type]).padStart(3, '0')}`;
    const popupContent = createAssetPopup(assetId, type, center);
    console.log('Full popup content:', popupContent); // Debug log
    layer.bindPopup(popupContent);

    dynamicAssets.push({
        id: assetId,
        type: type,
        marker: layer,
        position: center,
        status: 'active'
    });

    drawnItems.addLayer(layer);
    updateAssetStats();
}

// Handle PID placement - moved outside initializeGeomanControls for global access  
function handlePIDPlacement(layer, center, existingId = null) {
    const type = 'pid';
    const assetId = existingId || `${type.toUpperCase()}-${String(++assetCounter[type]).padStart(3, '0')}`;
    
    layer.setStyle({
        radius: 6,
        fillColor: assetColors.pid,
        color: '#ffffff',
        weight: 2,
        opacity: 1,
        fillOpacity: 0.9
    });
    
    layer.bindPopup(createAssetPopup(assetId, 'pid', center));
    
    dynamicAssets.push({
        id: assetId,
        type: 'pid',
        marker: layer,
        position: center,
        status: 'active'
    });
    
    drawnItems.addLayer(layer);
    updateAssetStats();
}

// Handle Cable Cam placement with icon marker
function handleCamCircleMarkerPlacement(layer, center, existingId = null) {
    const type = 'cam';
    const assetId = existingId || `${type.toUpperCase()}-${String(++assetCounter[type]).padStart(3, '0')}`;

    // Make the base circle marker invisible but clickable
    layer.setStyle({ fillOpacity: 0, stroke: false });
    layer.setRadius(12); // Ensure it has a clickable area
    layer.bindPopup(createAssetPopup(assetId, 'cam', center));

    // Create a custom pane for icons if it doesn't exist
    if (!map.getPane('assetIconPane')) {
        map.createPane('assetIconPane');
        map.getPane('assetIconPane').style.zIndex = 650; // Higher than polygons (400)
    }

    // Create a visible, non-clickable icon in the custom pane
    const iconMarker = L.marker(center, {
        icon: L.divIcon({
            html: '<i class="fa-solid fa-camera" style="color: #30d158; font-size: 20px; text-shadow: 0 0 5px rgba(0,0,0,0.5);"></i>',
            className: 'asset-icon',
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        }),
        pane: 'assetIconPane',
        interactive: false // The icon itself is not clickable
    });

    dynamicAssets.push({
        id: assetId,
        type: 'cam',
        marker: layer, // The invisible circle is the main marker for clicks
        iconMarker: iconMarker, // The visible icon
        position: center,
        status: 'active'
    });

    drawnItems.addLayer(layer);
    drawnItems.addLayer(iconMarker);
    updateAssetStats();
}

// Handle UAV Dock placement with icon marker
function handleUAVCircleMarkerPlacement(layer, center, existingId = null) {
    const type = 'uav';
    const assetId = existingId || `${type.toUpperCase()}-${String(++assetCounter[type]).padStart(3, '0')}`;

    // Make the base circle marker invisible but clickable
    layer.setStyle({ fillOpacity: 0, stroke: false });
    layer.setRadius(12); // Ensure it has a clickable area
    layer.bindPopup(createAssetPopup(assetId, 'uav', center));

    // Create a custom pane for icons if it doesn't exist
    if (!map.getPane('assetIconPane')) {
        map.createPane('assetIconPane');
        map.getPane('assetIconPane').style.zIndex = 650; // Higher than polygons (400)
    }

    // Create a visible, non-clickable icon in the custom pane
    const iconMarker = L.marker(center, {
        icon: L.divIcon({
            html: '<i class="fa-solid fa-plane" style="color: #ff9500; font-size: 20px; text-shadow: 0 0 5px rgba(0,0,0,0.5);"></i>',
            className: 'asset-icon',
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        }),
        pane: 'assetIconPane',
        interactive: false // The icon itself is not clickable
    });

    dynamicAssets.push({
        id: assetId,
        type: 'uav',
        marker: layer, // The invisible circle is the main marker for clicks
        iconMarker: iconMarker, // The visible icon
        position: center,
        status: 'active'
    });

    drawnItems.addLayer(layer);
    drawnItems.addLayer(iconMarker);
    updateAssetStats();
}

// Zone control functionality
document.querySelectorAll('.zone-btn').forEach(btn => {
    btn.addEventListener('click', function() {
        document.querySelectorAll('.zone-btn').forEach(b => b.classList.remove('active'));
        this.classList.add('active');

        const zone = this.dataset.zone;

        if (zone === 'all') {
            map.setView([24.5, 90.5], 7);
            Object.values(zonePolygons).forEach(polygon => {
                map.addLayer(polygon);
                polygon.setStyle({ weight: 2 });
            });
            assetMarkers.forEach(asset => {
                map.addLayer(asset.marker);
            });
            updateSectorStats();
        } else {
            // Hide all zones first
            Object.values(zonePolygons).forEach(polygon => {
                map.removeLayer(polygon);
            });
            assetMarkers.forEach(asset => {
                map.removeLayer(asset.marker);
            });

            // Show selected zone
            if (zonePolygons[zone]) {
                map.addLayer(zonePolygons[zone]);
                zonePolygons[zone].setStyle({ weight: 4 });
                map.fitBounds(zonePolygons[zone].getBounds(), { padding: [20, 20] });

                // Show assets for selected zone
                assetMarkers.filter(asset => asset.zone === zone).forEach(asset => {
                    map.addLayer(asset.marker);
                });
                
                updateSectorStats();
            }
        }
    });
});

// Update sector statistics based on selected zone
function updateSectorStats() {
    // Stats now reflect dynamic assets only
    const statCards = document.querySelectorAll('.stat-card');
    const pidCount = (dynamicAssets || []).filter(a => a.type === 'pid').length;
    const uavCount = (dynamicAssets || []).filter(a => a.type === 'uav').length;
    const camCount = (dynamicAssets || []).filter(a => a.type === 'cam').length;

    statCards[0].querySelector('.stat-number').textContent = pidCount;
    statCards[1].querySelector('.stat-number').textContent = uavCount;
    statCards[2].querySelector('.stat-number').textContent = camCount;
    statCards[3].querySelector('.stat-number').textContent = Math.floor(uavCount * 0.4); // Active patrols
}

// Border snapping utilities
function findNearestBorderPoint(latlng) {
    let nearestPoint = null;
    let minDistance = Infinity;
    
    for (let i = 0; i < realBorderLine.length - 1; i++) {
        const segmentStart = L.latLng(realBorderLine[i]);
        const segmentEnd = L.latLng(realBorderLine[i + 1]);
        
        const closestPoint = getClosestPointOnSegment(latlng, segmentStart, segmentEnd);
        const distance = latlng.distanceTo(closestPoint);
        
        if (distance < minDistance) {
            minDistance = distance;
            nearestPoint = closestPoint;
        }
    }
    
    return { point: nearestPoint, distance: minDistance };
}

function getClosestPointOnSegment(point, segmentStart, segmentEnd) {
    const A = point.lat - segmentStart.lat;
    const B = point.lng - segmentStart.lng;
    const C = segmentEnd.lat - segmentStart.lat;
    const D = segmentEnd.lng - segmentStart.lng;

    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let param = -1;
    
    if (lenSq !== 0) {
        param = dot / lenSq;
    }

    let xx, yy;
    if (param < 0) {
        xx = segmentStart.lat;
        yy = segmentStart.lng;
    } else if (param > 1) {
        xx = segmentEnd.lat;
        yy = segmentEnd.lng;
    } else {
        xx = segmentStart.lat + param * C;
        yy = segmentStart.lng + param * D;
    }

    return L.latLng(xx, yy);
}

function createBorderAlignedZone(centerPoint, width = STRIP_WIDTH) {
    const nearest = findNearestBorderPoint(centerPoint);
    const alignedCenter = nearest.point;
    
    // Create perpendicular strip zone aligned with border
    const stripCoords = [
        [alignedCenter.lat - width/2, alignedCenter.lng - width],
        [alignedCenter.lat - width/2, alignedCenter.lng + width],
        [alignedCenter.lat + width/2, alignedCenter.lng + width],
        [alignedCenter.lat + width/2, alignedCenter.lng - width]
    ];
    
    return { coords: stripCoords, distance: nearest.distance };
}

// Initialize Geoman drawing controls
function initializeGeomanControls() {
    // Add Geoman controls
    map.pm.addControls({
        position: 'topright',
        drawMarker: false, // Replaced with custom buttons
        drawCircleMarker: false, // Replaced with custom buttons
        drawPolyline: false,
        drawCircle: false,
        cutPolygon: false,
        editMode: true,
        dragMode: false,
        removalMode: true,
        drawText: false
    });

    const actions = [
    {
        text: 'Add PID Sensor',
        icon: '<i class="fa-solid fa-circle" style="font-size: 10px;"></i>',
        onClick: () => {
            window.currentAssetType = 'pid';
            map.pm.enableDraw('CircleMarker', { snappable: false });
        }
    },
    {
        text: 'Add Cable Cam',
        icon: '<i class="fa-solid fa-camera"></i>',
        onClick: () => {
            window.currentAssetType = 'cam';
            map.pm.enableDraw('CircleMarker', { snappable: false });
        }
    },
    {
        text: 'Add UAV Dock',
        icon: '<i class="fa-solid fa-plane"></i>',
        onClick: () => {
            window.currentAssetType = 'uav';
            map.pm.enableDraw('CircleMarker', { snappable: false });
        }
    },
];



    map.pm.Toolbar.createCustomControl({
        name: 'drawAssets',
        block: 'draw',
        title: 'Draw Assets',
        className: 'leaflet-pm-icon-marker',
        actions: actions,
    });

    // Disable snapping entirely
    map.pm.setGlobalOptions({ snappable: false, snapDistance: 0 });

    // Enhanced drawing event handlers with Geoman
    map.on('pm:create', function(e) {
        const layer = e.layer;
        const type = e.shape; // 'Polygon' | 'Rectangle' | 'Marker' | 'CircleMarker' etc.
        const center = (type === 'Marker' || type === 'CircleMarker') ? layer.getLatLng() : layer.getBounds().getCenter();

        if (type === 'Polygon' || type === 'Rectangle') {
            handleZoneCreation(layer, type, center);
            saveZonesToStorage();
        } else if (type === 'Marker') {
            // Determine asset type from the marker's CSS class
            let assetType = 'cam'; // default
            
            // Check the marker's className to determine asset type
            const markerElement = layer.getElement();
            if (markerElement) {
                const className = markerElement.className || '';
                if (className.includes('uav-marker')) {
                    assetType = 'uav';
                } else if (className.includes('cam-marker')) {
                    assetType = 'cam';
                }
            }
            
            // Fallback: check the icon HTML content
            if (assetType === 'cam') {
                const iconHtml = layer.options.icon?.options?.html || '';
                if (iconHtml.includes('fighter-jet')) {
                    assetType = 'uav';
                } else if (iconHtml.includes('satellite-dish')) {
                    assetType = 'cam';
                }
            }

            console.log('Asset type detected:', assetType); // Debug log
            handleAssetPlacement(layer, center, assetType);
            saveAssetsToStorage();
        } else if (type === 'CircleMarker') {
            const assetType = window.currentAssetType || 'pid';
            
            if (assetType === 'pid') {
                handlePIDPlacement(layer, center);
            } else if (assetType === 'cam') {
                handleCamCircleMarkerPlacement(layer, center);
            } else if (assetType === 'uav') {
                handleUAVCircleMarkerPlacement(layer, center);
            }
            
            // Reset asset type after placement
            window.currentAssetType = 'pid';
            saveAssetsToStorage();
        }
    });

    function handleZoneCreation(layer, type, center) {
        // Always treat as custom zone; no border alignment
        const nearest = findNearestBorderPoint(center);
        
        customZoneCounter++;
        const zoneId = `custom-zone-${customZoneCounter}`;
        const zoneName = prompt('Enter zone name:', `Custom Zone ${customZoneCounter}`) || `Custom Zone ${customZoneCounter}`;
        const zoneColor = zoneColors[customZoneCounter % zoneColors.length];
        
        layer.setStyle({
            color: zoneColor,
            fillColor: zoneColor,
            fillOpacity: 0.2,
            weight: 2
        });
        
        layer.bindPopup(createCustomZonePopup(zoneId, zoneName, zoneColor, nearest.distance));
        
        dynamicZones[zoneId] = {
            name: zoneName,
            layer: layer,
            coordinates: layer.getLatLngs()[0].map(latlng => [latlng.lat, latlng.lng]),
            type: 'custom',
            color: zoneColor,
            distanceFromBorder: nearest.distance
        };
        
        drawnItems.addLayer(layer);
        addCustomZoneButton(zoneId, zoneName);
    }

    map.on('pm:edit', function(e) {
        // Update stored coordinates for edited zones
        const layer = e.layer || null;
        if (layer) {
            // Check if it's a zone
            for (const [zid, z] of Object.entries(dynamicZones)) {
                if (z.layer === layer) {
                    z.coordinates = z.layer.getLatLngs()[0]?.map(ll => [ll.lat, ll.lng]) || z.coordinates;
                    saveZonesToStorage();
                    return; // Exit after finding and saving
                }
            }
            // Check if it's an asset
            for (const asset of dynamicAssets) {
                if (asset.marker === layer) {
                    asset.position = layer.getLatLng();
                    saveAssetsToStorage();
                    return; // Exit after finding and saving
                }
            }
        }
    });

    map.on('pm:remove', function(e) {
        // If a dynamic zone/asset is removed via Geoman removal, clean our registries if possible
        const removedLayer = e.layer;
        // Remove from dynamic assets if matched
        const idx = (dynamicAssets || []).findIndex(a => a.marker === removedLayer);
        if (idx !== -1) {
            dynamicAssets.splice(idx, 1);
            updateAssetStats();
            saveAssetsToStorage(); // Persist asset removal
        }
        // Remove from dynamic zones if matched
        for (const [zid, z] of Object.entries(dynamicZones)) {
            if (z.layer === removedLayer) {
                delete dynamicZones[zid];
                
                const button = document.getElementById(`zone-btn-${zid}`);
                if (button) button.remove();
                break;
            }
        }
        saveZonesToStorage();
    });
}

// Helper function to find zone ID by layer
function findZoneIdByLayer(layer) {
    for (const [zoneId, polygon] of Object.entries(zonePolygons)) {
        if (polygon === layer) {
            return zoneId;
        }
    }
    return null;
}

// Popup creation functions
function createBorderZonePopup(zoneId, zoneName, distance) {
    return `
        <div style="color: #fff; min-width: 200px; font-family: Arial, sans-serif;">
            <h4 style="margin: 0 0 8px 0; color: #00ff00;">${zoneName}</h4>
            <div style="margin-bottom: 8px;">
                <strong>Type:</strong> Border-Aligned Strip Zone
            </div>
            <div style="font-size: 12px; color: #ccc;">
                <strong>Distance from Border:</strong> ${Math.round(distance)}m<br>
                <strong>Status:</strong> Active<br>
                <strong>Created:</strong> ${new Date().toLocaleString()}
            </div>
            <div style="margin-top: 8px;">
                <button onclick="deleteCustomZone('${zoneId}')" style="background: #e74c3c; color: white; border: none; padding: 4px 8px; border-radius: 3px; cursor: pointer;">Delete Zone</button>
            </div>
        </div>
    `;
}

function createCustomZonePopup(zoneId, zoneName, zoneColor, distance) {
    return `
        <div style="color: #fff; min-width: 200px; font-family: Arial, sans-serif;">
            <h4 style="margin: 0 0 8px 0; color: ${zoneColor};">${zoneName}</h4>
            <div style="margin-bottom: 8px;">
                <strong>Type:</strong> Custom Zone
            </div>
            <div style="font-size: 12px; color: #ccc;">
                <strong>Distance from Border:</strong> ${Math.round(distance)}m<br>
                <strong>Status:</strong> Active<br>
                <strong>Created:</strong> ${new Date().toLocaleString()}
            </div>
            <div style="margin-top: 8px;">
                <button onclick="deleteCustomZone('${zoneId}')" style="background: #e74c3c; color: white; border: none; padding: 4px 8px; border-radius: 3px; cursor: pointer;">Delete Zone</button>
            </div>
        </div>
    `;
}

function createAssetPopup(assetId, type, position) {
    const typeNames = { pid: 'PID Sensor', uav: 'UAV Station', cam: 'Surveillance Camera' };
    const typeName = typeNames[type] || 'Asset';
    const nearest = findNearestBorderPoint(position);
    
    console.log('Creating popup for asset:', assetId, 'type:', type); // Debug log
    
    // Create buttons HTML
    let buttonsHtml = '';
    if (type === 'pid') {
        buttonsHtml = `
            <button onclick="openPIDDetails('${assetId}', ${position.lat}, ${position.lng})" 
                    style="background: #007aff; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; margin-right: 8px; font-size: 12px; font-weight: bold;">
                Details
            </button>
            <button onclick="deleteAsset('${assetId}')" 
                    style="background: #e74c3c; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold;">
                Remove Asset
            </button>`;
    } else if (type === 'cam') {
        buttonsHtml = `
            <button onclick="openCamDetails('${assetId}', ${position.lat}, ${position.lng})" 
                    style="background: #30d158; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; margin-right: 8px; font-size: 12px; font-weight: bold;">
                Details
            </button>
            <button onclick="deleteAsset('${assetId}')" 
                    style="background: #e74c3c; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold;">
                Remove Asset
            </button>`;
    } else if (type === 'uav') {
        buttonsHtml = `
            <button onclick="openUAVDetails('${assetId}', ${position.lat}, ${position.lng})" 
                    style="background: #ff9500; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; margin-right: 8px; font-size: 12px; font-weight: bold;">
                Details
            </button>
            <button onclick="deleteAsset('${assetId}')" 
                    style="background: #e74c3c; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold;">
                Remove Asset
            </button>`;
    } else {
        buttonsHtml = `
            <button onclick="deleteAsset('${assetId}')" 
                    style="background: #e74c3c; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold;">
                Remove Asset
            </button>`;
    }
    
    console.log('Buttons HTML:', buttonsHtml); // Debug log
    
    const popupHtml = `
        <div style="color: #fff; font-family: Arial, sans-serif; min-width: 250px; padding: 5px;">
            <h4 style="margin: 0 0 10px 0; color: ${assetColors[type]}; font-size: 16px; font-weight: bold;">${assetId}</h4>
            <div style="margin-bottom: 10px; font-size: 13px;">
                <strong>Type:</strong> ${typeName}
            </div>
            <div style="font-size: 11px; color: #ccc; line-height: 1.4; margin-bottom: 15px;">
                <strong>Position:</strong> ${position.lat.toFixed(4)}, ${position.lng.toFixed(4)}<br>
                <strong>Distance from Border:</strong> ${Math.round(nearest.distance)}m<br>
                <strong>Status:</strong> <span style="color: #30d158;">Active</span><br>
                <strong>Deployed:</strong> ${new Date().toLocaleString()}
            </div>
            <div style="text-align: center;">
                ${buttonsHtml}
            </div>
        </div>
    `;
    
    return popupHtml;
}

// Update asset statistics
function updateAssetStats() {
    const pidCount = dynamicAssets.filter(a => a.type === 'pid').length;
    const uavCount = dynamicAssets.filter(a => a.type === 'uav').length;
    const camCount = dynamicAssets.filter(a => a.type === 'cam').length;
    
    const statCards = document.querySelectorAll('.stat-card');
    if (statCards.length >= 3) {
        statCards[0].querySelector('.stat-number').textContent = pidCount;
        statCards[1].querySelector('.stat-number').textContent = uavCount;
        statCards[2].querySelector('.stat-number').textContent = camCount;
    }
}

// Delete asset function
function deleteAsset(assetId) {
    const assetIndex = dynamicAssets.findIndex(a => a.id === assetId);
    if (assetIndex !== -1) {
        const asset = dynamicAssets[assetIndex];
        map.removeLayer(asset.marker);
        drawnItems.removeLayer(asset.marker);
        
        // Remove icon marker if it exists (for cam and uav assets)
        if (asset.iconMarker) {
            map.removeLayer(asset.iconMarker);
            drawnItems.removeLayer(asset.iconMarker);
        }
        
        dynamicAssets.splice(assetIndex, 1);
        updateAssetStats();
        saveAssetsToStorage(); // Persist asset removal
    }
}

// Add custom zone button to controls
function addCustomZoneButton(zoneId, zoneName) {
    const zoneControls = document.querySelector('.zone-controls');
    const button = document.createElement('button');
    button.className = 'zone-btn';
    button.dataset.zone = zoneId;
    button.textContent = zoneName;
    button.id = `zone-btn-${zoneId}`;
    
    button.addEventListener('click', function() {
        document.querySelectorAll('.zone-btn').forEach(b => b.classList.remove('active'));
        this.classList.add('active');

        // Hide all zones and assets
        Object.values(zonePolygons).forEach(polygon => {
            map.removeLayer(polygon);
        });
        Object.values(dynamicZones).forEach(zone => {
            map.removeLayer(zone.layer);
        });
        assetMarkers.forEach(asset => {
            map.removeLayer(asset.marker);
        });
        dynamicAssets.forEach(asset => {
            map.removeLayer(asset.marker);
        });

        // Show selected zone
        if (dynamicZones[zoneId]) {
            map.addLayer(dynamicZones[zoneId].layer);
            dynamicZones[zoneId].layer.setStyle({ weight: 4 });
            map.fitBounds(dynamicZones[zoneId].layer.getBounds(), { padding: [20, 20] });
        }
    });
    
    zoneControls.appendChild(button);
}

// Delete custom zone (updated for dynamic zones)
function deleteCustomZone(zoneId) {
    // Check dynamic zones first
    if (dynamicZones[zoneId]) {
        map.removeLayer(dynamicZones[zoneId].layer);
        drawnItems.removeLayer(dynamicZones[zoneId].layer);
        delete dynamicZones[zoneId];
        
        const button = document.getElementById(`zone-btn-${zoneId}`);
        if (button) {
            button.remove();
        }
        
        // Persist changes
        saveZonesToStorage();

        document.querySelector('.zone-btn[data-zone="all"]').click();
        return;
    }
    
    // No fallback to original zones (removed)
}

// Initialize Geoman controls
initializeGeomanControls();
// Load any persisted zones
loadZonesFromStorage();
loadAssetsFromStorage();

// Initialize assets (no-op for dynamic-only mode)
generateAssetPositions();

// Alert System Functions
document.getElementById('alertBell').addEventListener('click', function() {
    const dropdown = document.getElementById('alertDropdown');
    dropdown.classList.toggle('show');
});

document.addEventListener('click', function(event) {
    const bell = document.getElementById('alertBell');
    const dropdown = document.getElementById('alertDropdown');
    if (!bell.contains(event.target) && !dropdown.contains(event.target)) {
        dropdown.classList.remove('show');
    }
});

function createAlert(type, zone, assetId, severity = 'high', location, additionalData = {}) {
    const alert = {
        id: ++alertCounter,
        type: type,
        zone: zone,
        assetId: assetId,
        severity: severity,
        timestamp: new Date(),
        status: 'active',
        location: location,
        ...additionalData
    };

    activeAlerts.unshift(alert);
    updateAlertUI();

    // Enhanced PID detection with confirmation and delay
    if (type === 'human_detection' && location) {
        handlePIDDetection(assetId, zone, location, alert);
    }

    return alert;
}

// Enhanced PID detection handler with confirmation system
function handlePIDDetection(pidId, zone, location, alert) {
    // Check if this PID already has a detection timer running
    if (pidDetectionTimers.has(pidId)) {
        clearTimeout(pidDetectionTimers.get(pidId));
    }
    
    // Start confirmation process
    console.log(`PID ${pidId}: Motion detected, confirming human presence...`);
    alert.status = 'confirming';
    alert.confirmationStarted = new Date();
    updateAlertUI();
    
    // Simulate 3-5 second confirmation process
    const confirmationTime = 3000 + Math.random() * 2000; // 3-5 seconds
    
    const confirmationTimer = setTimeout(() => {
        // Confirmation complete - human presence confirmed
        console.log(`PID ${pidId}: Human presence CONFIRMED`);
        alert.status = 'confirmed';
        alert.confirmedAt = new Date();
        updateAlertUI();
        
        // Start 10-second launch delay
        console.log(`PID ${pidId}: UAV launch in 10 seconds...`);
        alert.launchCountdown = 10;
        
        const launchTimer = setInterval(() => {
            alert.launchCountdown--;
            updateAlertUI();
            
            if (alert.launchCountdown <= 0) {
                clearInterval(launchTimer);
                // Launch UAV
                console.log(`PID ${pidId}: Launching UAV now!`);
                dispatchUAVWithETA(zone, location, alert);
            }
        }, 1000);
        
        pidDetectionTimers.delete(pidId);
    }, confirmationTime);
    
    pidDetectionTimers.set(pidId, confirmationTimer);
}

// Enhanced UAV dispatch with ETA calculations
function dispatchUAVWithETA(zone, destination, alert) {
    // Find available UAVs (check both static and dynamic assets)
    let availableUAVs = [];
    
    // Check dynamic assets first
    const dynamicUAVs = dynamicAssets.filter(asset =>
        asset.type === 'uav' && 
        asset.status === 'active' &&
        !dispatchedUAVs.has(asset.id)
    );
    
    // Check static assets as fallback
    const staticUAVs = assetMarkers.filter(asset =>
        asset.type === 'uav' && 
        asset.zone === zone &&
        !dispatchedUAVs.has(asset.marker._leaflet_id) &&
        (asset.dronesAvailable || 1) > 0
    );
    
    availableUAVs = dynamicUAVs.length > 0 ? dynamicUAVs : staticUAVs;
    
    if (availableUAVs.length > 0) {
        const selectedUAV = availableUAVs[0];
        const uavId = selectedUAV.id || `UAV-${Math.floor(Math.random() * 999) + 1}`;
        
        // Get UAV position
        const startPos = selectedUAV.position || selectedUAV.marker.getLatLng();
        const endPos = destination;
        
        // Calculate distance in kilometers
        const distance = calculateDistance(startPos, endPos);
        
        // Battery constraint calculations
        const maxFlightTime = 60 * 60; // 3600 seconds (60 minutes full battery)
        const batteryBackup = 90; // 90% battery available
        const totalFlightTime = (batteryBackup / 100) * maxFlightTime; // 3240 seconds
        
        // Calculate ETA with precise distance-based formula
        const launchTime = 0; // Launch time is immediate after countdown
        const firstKmTime = 5 * 60; // 5 minutes for first kilometer (in seconds)
        let totalETA;
        let perKmTime;
        
        if (distance <= 1) {
            // If distance ≤ 1 km: eta = launchTime + firstKmTime
            totalETA = launchTime + firstKmTime;
        } else {
            // If distance > 1 km: eta = launchTime + firstKmTime + (distance - 1) * perKmTime
            perKmTime = 120 + Math.random() * 60; // random between 2 and 3 minutes (in seconds)
            totalETA = launchTime + firstKmTime + (distance - 1) * perKmTime;
        }
        
        // Check if mission is within battery constraints
        if (totalETA > totalFlightTime) {
            console.warn(`Mission exceeds battery capacity: ${totalETA}s required, ${totalFlightTime}s available`);
            alert.status = 'Battery insufficient for mission';
            updateAlertUI();
            return;
        }
        
        totalETA = totalETA / 60; // Convert back to minutes for display
        
        // Create mission object
        const mission = {
            id: `mission-${Date.now()}`,
            uavId: uavId,
            pidId: alert.assetId,
            startPos: startPos,
            destination: endPos,
            distance: distance,
            totalETA: totalETA,
            totalETASeconds: totalETA * 60, // Keep seconds for calculations
            remainingETA: totalETA,
            remainingETASeconds: totalETA * 60,
            batteryLevel: batteryBackup, // Starting battery level (90%)
            maxFlightTime: maxFlightTime,
            totalFlightTime: totalFlightTime,
            firstKmTime: firstKmTime,
            perKmTime: perKmTime || firstKmTime, // Use firstKmTime if distance <= 1km
            elapsedTime: 0,
            distanceCovered: 0,
            launchedAt: new Date(),
            status: 'en_route',
            alert: alert
        };
        
        // Store mission
        uavMissions.set(mission.id, mission);
        dispatchedUAVs.add(selectedUAV.id || selectedUAV.marker._leaflet_id);
        
        // Update alert with mission info
        alert.status = 'uav_dispatched';
        alert.missionId = mission.id;
        alert.uavId = uavId;
        alert.eta = totalETA;
        alert.launchedAt = new Date();
        
        console.log(`UAV ${uavId} dispatched to PID ${alert.assetId}`);
        console.log(`Distance: ${distance.toFixed(2)}km, ETA: ${totalETA.toFixed(1)} minutes`);
        
        // Create animated UAV marker with ETA display
        const animatedMarker = L.marker(startPos, {
            icon: L.divIcon({
                html: `<div class="uav-mission-marker">
                    <i class="fas fa-plane"></i>
                    <div class="eta-display">${Math.ceil(totalETA)}min</div>
                </div>`,
                className: 'uav-animated-marker',
                iconSize: [40, 40],
                iconAnchor: [20, 20]
            })
        }).addTo(map);
        
        mission.animatedMarker = animatedMarker;
        animatedMarkers.push(animatedMarker);
        
        // Start mission tracking
        startMissionTracking(mission);
        
        // Update UAV details page if open
        updateUAVDetailsPage(mission);
        
        return selectedUAV;
    }
    
    console.log('No available UAVs found for dispatch');
    return null;
}

// Calculate distance between two points in kilometers
function calculateDistance(pos1, pos2) {
    const R = 6371; // Earth's radius in km
    const dLat = (pos2.lat - pos1.lat) * Math.PI / 180;
    const dLon = (pos2.lng - pos1.lng) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
        Math.cos(pos1.lat * Math.PI / 180) * Math.cos(pos2.lat * Math.PI / 180) *
        Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

// Start tracking mission progress with dynamic ETA calculation
function startMissionTracking(mission) {
    const updateInterval = 1000; // Update every second
    
    const tracker = setInterval(() => {
        // Increment elapsed time
        mission.elapsedTime += 1; // seconds
        
        // Calculate distance covered based on elapsed time
        mission.distanceCovered = computeDistanceCovered(mission.elapsedTime, mission);
        
        // Calculate remaining distance
        const remainingDistance = mission.distance - mission.distanceCovered;
        
        // Update ETA dynamically based on remaining distance
        mission.remainingETASeconds = computeETA(remainingDistance, mission);
        mission.remainingETA = mission.remainingETASeconds / 60; // Convert to minutes
        
        // Update battery based on elapsed time and distance
        const batteryUsageRate = mission.totalFlightTime > 0 ? (100 / mission.totalFlightTime) : 0;
        const batteryUsed = mission.elapsedTime * batteryUsageRate;
        mission.batteryLevel = Math.max(0, mission.batteryLevel - (batteryUsed / 60)); // Drain per second
        
        // Calculate progress for position updates
        const progress = Math.min(mission.distanceCovered / mission.distance, 1);
        
        // Update position
        if (mission.animatedMarker && progress < 1) {
            const newLat = mission.startPos.lat + (mission.destination.lat - mission.startPos.lat) * progress;
            const newLng = mission.startPos.lng + (mission.destination.lng - mission.startPos.lng) * progress;
            mission.animatedMarker.setLatLng([newLat, newLng]);
            
            // Update ETA display
            const etaMinutes = Math.ceil(mission.remainingETA);
            const etaSeconds = Math.round(mission.remainingETASeconds % 60);
            mission.animatedMarker.setIcon(L.divIcon({
                html: `<div class="uav-mission-marker">
                    <i class="fas fa-plane"></i>
                    <div class="eta-display">${etaMinutes}:${etaSeconds.toString().padStart(2, '0')}</div>
                    <div class="battery-display">${Math.round(mission.batteryLevel)}%</div>
                </div>`,
                className: 'uav-animated-marker',
                iconSize: [50, 50],
                iconAnchor: [25, 25]
            }));
        }
        
        // Mission complete when distance covered >= total distance
        if (mission.distanceCovered >= mission.distance || mission.remainingETASeconds <= 0) {
            clearInterval(tracker);
            completeMission(mission);
        }
        
        // Check battery constraints
        if (mission.batteryLevel <= 5) {
            console.warn(`UAV ${mission.uavId} low battery - returning to base`);
            clearInterval(tracker);
            completeMission(mission);
        }
        
        // Update UAV details page
        updateUAVDetailsPage(mission);
        updateAlertUI();
    }, updateInterval);
    
    mission.tracker = tracker;
}

// Compute distance covered based on elapsed time
function computeDistanceCovered(elapsedTime, mission) {
    const firstKmTime = mission.firstKmTime; // seconds for first km
    const perKmTime = mission.perKmTime; // seconds per additional km
    
    if (elapsedTime <= firstKmTime) {
        // Linear progress over first kilometer
        return (elapsedTime / firstKmTime) * Math.min(1, mission.distance);
    } else {
        // First km completed, now working on additional distance
        const remainingTime = elapsedTime - firstKmTime;
        const additionalDistance = remainingTime / perKmTime;
        return Math.min(mission.distance, 1 + additionalDistance);
    }
}

// Compute ETA for remaining distance
function computeETA(remainingDistance, mission) {
    if (remainingDistance <= 0) return 0;
    
    const firstKmTime = mission.firstKmTime; // seconds
    const perKmTime = mission.perKmTime; // seconds per km
    
    if (remainingDistance <= 1) {
        // Remaining distance is within first kilometer
        return remainingDistance * firstKmTime;
    } else {
        // First km + additional distance
        return firstKmTime + (remainingDistance - 1) * perKmTime;
    }
}

// Complete mission
function completeMission(mission) {
    console.log(`Mission ${mission.id} completed - UAV ${mission.uavId} reached PID ${mission.pidId}`);
    
    // Remove animated marker
    if (mission.animatedMarker) {
        map.removeLayer(mission.animatedMarker);
        const index = animatedMarkers.indexOf(mission.animatedMarker);
        if (index > -1) animatedMarkers.splice(index, 1);
    }
    
    // Update mission status
    mission.status = 'completed';
    mission.completedAt = new Date();
    
    // Update alert
    if (mission.alert) {
        mission.alert.status = 'investigated';
        mission.alert.investigatedAt = new Date();
        mission.alert.finalBatteryLevel = mission.batteryLevel;
    }
    
    // Release UAV
    dispatchedUAVs.delete(mission.uavId);
    
    // Update UAV details page
    updateUAVDetailsPage(mission);
    
    // Clean up mission after 5 minutes
    setTimeout(() => {
        uavMissions.delete(mission.id);
    }, 300000);
    
    updateAlertUI();
}

// Update UAV details page with real-time mission data
function updateUAVDetailsPage(mission) {
    // Store mission data for UAV details page
    const uavDetailsData = {
        uavId: mission.uavId,
        lat: mission.startPos.lat,
        lng: mission.startPos.lng,
        isActive: true,
        flightStatus: mission.status === 'completed' ? 'Docked' : 'In Flight',
        batteryLevel: Math.round(mission.batteryLevel),
        flightTime: Math.round(mission.elapsedTime / 60), // Use actual elapsed time
        altitude: mission.status === 'completed' ? 0 : Math.floor(Math.random() * 100 + 150),
        speed: mission.status === 'completed' ? 0 : Math.floor(Math.random() * 20 + 25),
        gpsSignal: Math.floor(Math.random() * 20 + 80),
        temperature: (Math.random() * 10 + 20).toFixed(1),
        missionStatus: mission.status === 'completed' ? 'Standby' : 'Active Mission',
        lastUpdate: new Date().toLocaleString(),
        // Mission specific data with dynamic calculations
        targetPID: mission.pidId,
        distance: mission.distance.toFixed(2),
        distanceCovered: mission.distanceCovered.toFixed(2),
        remainingDistance: (mission.distance - mission.distanceCovered).toFixed(2),
        totalETA: mission.totalETA.toFixed(1),
        remainingETA: mission.remainingETA.toFixed(1),
        remainingETASeconds: Math.round(mission.remainingETASeconds),
        elapsedTime: mission.elapsedTime,
        missionProgress: mission.distance > 0 ? ((mission.distanceCovered / mission.distance) * 100).toFixed(1) : 0,
        // Battery constraints
        maxFlightTime: Math.round(mission.maxFlightTime / 60), // in minutes
        totalFlightTime: Math.round(mission.totalFlightTime / 60), // in minutes
        batteryTimeRemaining: Math.round((mission.batteryLevel / 100) * (mission.maxFlightTime / 60)) // in minutes
    };
    
    sessionStorage.setItem('uavDetailsData', JSON.stringify(uavDetailsData));
}

function dispatchUAV(zone, destination, alert) {
    const zoneUAVs = assetMarkers.filter(asset =>
        asset.type === 'uav' && 
        asset.zone === zone &&
        !dispatchedUAVs.has(asset.marker._leaflet_id) &&
        asset.dronesAvailable > 0
    );

    if (zoneUAVs.length > 0) {
        const selectedUAV = zoneUAVs[0];
        dispatchedUAVs.add(selectedUAV.marker._leaflet_id);
        
        const startPos = selectedUAV.marker.getLatLng();
        const endPos = destination;

        // Create animated UAV marker
        const animatedMarker = L.marker(startPos, {
            icon: L.divIcon({
                html: '<i class="fas fa-plane"></i>',
                className: 'uav-animated-marker',
                iconSize: [24, 24],
                iconAnchor: [12, 12]
            })
        }).addTo(map);

        animatedMarkers.push(animatedMarker);
        
        // Animate the UAV flight
        let step = 0;
        const totalSteps = 150;
        const latDiff = endPos.lat - startPos.lat;
        const lngDiff = endPos.lng - startPos.lng;

        const animate = () => {
            if (step > totalSteps) {
                map.removeLayer(animatedMarker);
                dispatchedUAVs.delete(selectedUAV.marker._leaflet_id);
                
                // Mark alert as investigated
                alert.status = 'investigated';
                alert.investigatedAt = new Date();
                updateAlertUI();
                return;
            }
            
            const newLat = startPos.lat + (latDiff * step / totalSteps);
            const newLng = startPos.lng + (lngDiff * step / totalSteps);
            animatedMarker.setLatLng([newLat, newLng]);
            step++;
            requestAnimationFrame(animate);
        };
        
        animate();

        // Update UAV availability
        selectedUAV.dronesAvailable--;
        return selectedUAV;
    }
    return null;
}

function updateAlertUI() {
    const badge = document.getElementById('alertBadge');
    const bell = document.getElementById('alertBell');
    const content = document.getElementById('alertContent');

    const activeCount = activeAlerts.filter(alert => alert.status === 'active').length;
    badge.textContent = activeCount;
    badge.style.display = activeCount > 0 ? 'flex' : 'none';

    if (activeCount > 0) {
        bell.classList.add('active');
    } else {
        bell.classList.remove('active');
    }

    content.innerHTML = '';
    if (activeAlerts.length === 0) {
        content.innerHTML = '<div style="padding: 20px; text-align: center; color: #666;">No alerts</div>';
        return;
    }
    
    // Show most recent high-priority encounter first
    const mostRecent = activeAlerts.find(alert => 
        alert.type === 'human_detection' && alert.status === 'active'
    );
    if (mostRecent) {
        content.innerHTML += createRecentEncounterHTML(mostRecent);
    }
    
    const alertListHTML = activeAlerts.slice(0, 10).map(alert => createAlertItemHTML(alert)).join('');
    content.innerHTML += `<div class="alert-list">${alertListHTML}</div>`;
}

function createRecentEncounterHTML(alert) {
    const timeAgo = Math.floor((new Date() - alert.timestamp) / 1000 / 60);
    const zoneInfo = zones[alert.zone];
    const confidence = (88 + Math.random() * 12).toFixed(1);
    const estimatedPersons = Math.floor(Math.random() * 3) + 1;
    const movementDirections = ['North-East', 'South-East', 'North-West', 'East', 'West'];
    const movement = movementDirections[Math.floor(Math.random() * movementDirections.length)];

    return `
        <div class="recent-encounter">
            <div class="encounter-header">
                <span class="encounter-title">
                    <i class="fas fa-crosshairs"></i>
                    RECENT HUMAN DETECTION
                </span>
                <span class="encounter-time">${timeAgo}m ago</span>
            </div>
            <div class="encounter-details">
                <div class="encounter-field">
                    <span class="label">Sector:</span>
                    <span class="value">${alert.sector || 'Unknown'}</span>
                </div>
                <div class="encounter-field">
                    <span class="label">PID Unit:</span>
                    <span class="value">${alert.assetId}</span>
                </div>
                <div class="encounter-field">
                    <span class="label">Confidence:</span>
                    <span class="value">${confidence}%</span>
                </div>
                <div class="encounter-field">
                    <span class="label">Movement:</span>
                    <span class="value">${movement}</span>
                </div>
                <div class="encounter-field">
                    <span class="label">Est. Persons:</span>
                    <span class="value">${estimatedPersons}</span>
                </div>
                <div class="encounter-field">
                    <span class="label">Distance:</span>
                    <span class="value">${(Math.random() * 3 + 0.5).toFixed(1)}km</span>
                </div>
            </div>
            <div class="dispatch-status">
                <i class="fas fa-plane dispatch-icon"></i>
                <span>UAV dispatched • ETA: ${Math.floor(Math.random() * 4 + 2)}min ${Math.floor(Math.random() * 60)}s</span>
            </div>
        </div>
    `;
}

function createAlertItemHTML(alert) {
    const timeAgo = Math.floor((new Date() - alert.timestamp) / 1000 / 60);
    const zoneInfo = zones[alert.zone];

    let priorityClass = 'priority-low';
    if (alert.severity === 'medium') priorityClass = 'priority-medium';
    if (alert.severity === 'high') priorityClass = 'priority-high';

    let alertText = '';
    let statusText = '';
    let alertIcon = '';
    
    switch(alert.type) {
        case 'human_detection':
            alertText = `Human detected at ${alert.assetId}`;
            statusText = alert.status === 'active' ? 'UAV dispatched' : 'Investigated';
            alertIcon = 'fas fa-user';
            break;
        case 'motion_detected':
            alertText = `Motion detected at ${alert.assetId}`;
            statusText = 'Analyzing...';
            alertIcon = 'fas fa-running';
            break;
        case 'maintenance':
            alertText = `${alert.assetId} requires maintenance`;
            statusText = 'Scheduled';
            alertIcon = 'fas fa-wrench';
            break;
        case 'system_error':
            alertText = `${alert.assetId} system error`;
            statusText = 'Technician dispatched';
            alertIcon = 'fas fa-exclamation-circle';
            break;
        case 'low_battery':
            alertText = `${alert.assetId} low battery`;
            statusText = 'Return to base';
            alertIcon = 'fas fa-battery-quarter';
            break;
        default:
            alertText = `Alert from ${alert.assetId}`;
            statusText = 'Processing';
            alertIcon = 'fas fa-info-circle';
    }

    return `
        <div class="alert-item-detailed ${alert.severity}" data-lat="${alert.location?.lat || 0}" data-lng="${alert.location?.lng || 0}">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <i class="${alertIcon}" style="color: ${alert.severity === 'high' ? '#ff453a' : alert.severity === 'medium' ? '#ff9500' : '#30d158'}; font-size: 12px;"></i>
                    <strong>${alertText}</strong>
                </div>
                <span style="font-size: 11px; color: #999;">${timeAgo}m ago</span>
            </div>
            <div style="font-size: 12px; color: #ccc; margin-bottom: 5px;">
                Sector: ${alert.sector || 'Unknown'} • Status: ${statusText}
            </div>
            <div style="font-size: 11px; color: #666;">
                ID: ${alert.id} • Priority: ${alert.severity.toUpperCase()}
                ${alert.status === 'investigated' ? ' • <span style="color: #30d158;">RESOLVED</span>' : ''}
            </div>
        </div>
    `;
}

function clearAllAlerts() {
    activeAlerts = [];
    updateAlertUI();
    updateSidebarAlerts();
    document.getElementById('alertDropdown').classList.remove('show');
}

// Simulate realistic alert generation based on border activity patterns
function simulateAlerts() {
    const zoneKeys = Object.keys(zones);
    if (zoneKeys.length === 0 || assetMarkers.length === 0) {
        return; // no-op in dynamic-only mode
    }

    const alertTypes = [
        { type: 'human_detection', probability: 0.12, severity: 'high' },
        { type: 'motion_detected', probability: 0.25, severity: 'medium' },
        { type: 'maintenance', probability: 0.08, severity: 'low' },
        { type: 'system_error', probability: 0.05, severity: 'medium' },
        { type: 'low_battery', probability: 0.10, severity: 'low' }
    ];

    setInterval(() => {
        if (Math.random() < 0.4) { // 40% chance of alert every interval
            const randomZoneKey = zoneKeys[Math.floor(Math.random() * zoneKeys.length)];
            const zone = zones[randomZoneKey];
            
            // Select random asset from the zone
            const zoneAssets = assetMarkers.filter(a => a.zone === randomZoneKey);
            if (zoneAssets.length === 0) return;
            
            const randomAsset = zoneAssets[Math.floor(Math.random() * zoneAssets.length)];
            const assetLocation = randomAsset.marker.getLatLng();
            
            // Determine alert type
            let selectedAlert = alertTypes[0];
            const rand = Math.random();
            let cumulative = 0;
            
            for (const alertType of alertTypes) {
                cumulative += alertType.probability;
                if (rand < cumulative) {
                    selectedAlert = alertType;
                    break;
                }
            }

            // Create alert with additional context
            createAlert(
                selectedAlert.type, 
                randomZoneKey, 
                randomAsset.id, 
                selectedAlert.severity, 
                assetLocation,
                { 
                    sector: randomAsset.sector,
                    assetType: randomAsset.type
                }
            );
            
            updateSidebarAlerts();
        }
    }, 12000); // Every 12 seconds
}

function updateSidebarAlerts() {
    const sidebarAlerts = document.querySelector('.alert-panel');
    const recentAlerts = activeAlerts.slice(0, 3);

    if (recentAlerts.length === 0) {
        sidebarAlerts.innerHTML = '<div style="text-align: center; color: #666; padding: 20px;">No active alerts</div>';
        return;
    }

    sidebarAlerts.innerHTML = recentAlerts.map(alert => {
        const timeAgo = Math.floor((new Date() - alert.timestamp) / 1000 / 60);
        const zoneInfo = zones[alert.zone];
        
        let priorityClass = 'priority-high';
        if (alert.severity === 'medium') priorityClass = 'priority-medium';
        if (alert.severity === 'low') priorityClass = 'priority-low';

        let alertText = '';
        switch(alert.type) {
            case 'human_detection':
                alertText = 'Human detection';
                break;
            case 'motion_detected':
                alertText = 'Motion detected';
                break;
            case 'maintenance':
                alertText = 'Maintenance due';
                break;
            case 'system_error':
                alertText = 'System error';
                break;
            case 'low_battery':
                alertText = 'Low battery';
                break;
            default:
                alertText = 'System alert';
        }

        return `
            <div class="alert-item">
                <div style="display: flex; align-items: center;">
                    <div class="alert-priority ${priorityClass}"></div>
                    <div>
                        <div>${alert.sector || zoneInfo.name.split(' ')[0]} - ${alert.assetId}</div>
                        <div style="font-size: 11px; color: #999;">${alertText}</div>
                    </div>
                </div>
                <div style="font-size: 11px; color: #999;">${timeAgo}m ago</div>
            </div>
        `;
    }).join('');
}

// Enhanced threat simulation with realistic patterns
function simulateRealisticThreats() {
    const highRiskZones = ['tripura', 'west-bengal']; // Higher activity zones
    const nightHours = new Date().getHours() >= 22 || new Date().getHours() <= 6;
    
    setInterval(() => {
        if (Object.keys(zones).length === 0 || assetMarkers.length === 0) return;

        // Higher probability during night hours
        const alertProbability = nightHours ? 0.6 : 0.3;
        
        if (Math.random() < alertProbability) {
            // Bias towards high-risk zones
            const targetZone = Math.random() < 0.6 && highRiskZones.length > 0 
                ? highRiskZones[Math.floor(Math.random() * highRiskZones.length)]
                : Object.keys(zones)[Math.floor(Math.random() * Object.keys(zones).length)];
                
            simulateZoneActivity(targetZone);
        }
    }, 15000); // Every 15 seconds
}

function simulateZoneActivity(zoneKey) {
    const zone = zones[zoneKey];
    const zoneAssets = assetMarkers.filter(a => a.zone === zoneKey);
    
    if (zoneAssets.length === 0) return;
    
    // Prioritize PIDs for human detection
    const pidAssets = zoneAssets.filter(asset => {
        const lat = asset.marker.getLatLng().lat;
        const bounds = L.polygon(zone.coordinates).getBounds();
        const relativePosition = (lat - bounds.getSouth()) / (bounds.getNorth() - bounds.getSouth());
        return relativePosition < 0.4; // Bottom 40% of zone
    });
    
    const targetPids = pidAssets.length > 0 ? pidAssets : zoneAssets;
    const randomPid = targetPids[Math.floor(Math.random() * targetPids.length)];
    
    const severityWeights = Math.random() < 0.3 ? 'high' : Math.random() < 0.6 ? 'medium' : 'low';
    const alertTypes = ['human_detection', 'motion_detected', 'maintenance', 'system_error'];
    const alertType = alertTypes[Math.floor(Math.random() * alertTypes.length)];
    
    createAlert(
        alertType,
        zoneKey,
        randomPid.id,
        severityWeights,
        randomPid.marker.getLatLng(),
        { 
            sector: randomPid.sector,
            assetType: randomPid.type
        }
    );
}

function simulateWeatherAlert(weather) {
    const zoneKeys = Object.keys(zones);
    if (zoneKeys.length === 0 || assetMarkers.length === 0) return;

    const randomZone = zoneKeys[Math.floor(Math.random() * zoneKeys.length)];
    const zoneAssets = assetMarkers.filter(a => a.zone === randomZone && a.type === 'pid');
    
    if (zoneAssets.length > 0) {
        const randomAsset = zoneAssets[Math.floor(Math.random() * zoneAssets.length)];
        createAlert(
            'motion_detected',
            randomZone,
            randomAsset.id,
            'low',
            randomAsset.marker.getLatLng(),
            { 
                sector: randomAsset.sector,
                assetType: randomAsset.type,
                environmentalFactor: weather
            }
        );
    }
}

// Border crossing simulation with realistic patterns
function simulateBorderActivity() {
    const crossingPatterns = {
        'tripura': { frequency: 0.8, peak: [22, 6] }, // High activity, night peak
        'west-bengal': { frequency: 0.6, peak: [20, 4] },
        'assam': { frequency: 0.4, peak: [23, 5] },
        'meghalaya': { frequency: 0.3, peak: [21, 3] },
        'mizoram': { frequency: 0.2, peak: [22, 2] }
    };
    
    setInterval(() => {
        if (Object.keys(zones).length === 0 || assetMarkers.length === 0) return;
        const currentHour = new Date().getHours();
        
        Object.keys(crossingPatterns).forEach(zone => {
            const pattern = crossingPatterns[zone];
            const isPeakHour = currentHour >= pattern.peak[0] || currentHour <= pattern.peak[1];
            const adjustedFrequency = isPeakHour ? pattern.frequency * 1.5 : pattern.frequency;
            
            if (Math.random() < adjustedFrequency * 0.1) {
                generateBorderCrossingAlert(zone);
            }
        });
    }, 20000); // Every 20 seconds
}

function generateBorderCrossingAlert(zoneKey) {
    const zone = zones[zoneKey];
    const pidAssets = assetMarkers.filter(a => a.zone === zoneKey && a.type === 'pid');
    
    if (!zone) return;
    if (pidAssets.length > 0) {

        // Select PIDs closer to the border (southern coordinates)
        const borderPids = pidAssets.filter(asset => {
            const lat = asset.marker.getLatLng().lat;
            const bounds = L.polygon(zone.coordinates).getBounds();
            const relativePosition = (lat - bounds.getSouth()) / (bounds.getNorth() - bounds.getSouth());
            return relativePosition < 0.4; // Bottom 40% of zone
        });
        
        const targetPids = borderPids.length > 0 ? borderPids : pidAssets;
        const randomPid = targetPids[Math.floor(Math.random() * targetPids.length)];
        
        createAlert(
            'human_detection',
            zoneKey,
            randomPid.id,
            'high',
            randomPid.marker.getLatLng(),
            {
                sector: randomPid.sector,
                assetType: 'pid',
                crossingAttempt: true,
                estimatedPersons: Math.floor(Math.random() * 4) + 1
            }
        );
    }
}

// Asset status monitoring
function monitorAssetHealth() {
    setInterval(() => {
        const allAssets = [...assetMarkers];
        
        // Random asset maintenance alerts
        if (Math.random() < 0.1) {
            const randomAsset = allAssets[Math.floor(Math.random() * allAssets.length)];
            createAlert(
                'maintenance',
                randomAsset.zone,
                randomAsset.id,
                'low',
                randomAsset.marker.getLatLng(),
                {
                    sector: randomAsset.sector,
                    assetType: randomAsset.type,
                    maintenanceType: ['Routine', 'Calibration', 'Battery Replacement', 'Sensor Cleaning'][Math.floor(Math.random() * 4)]
                }
            );
        }
        
        // UAV battery monitoring
        const uavAssets = allAssets.filter(a => a.type === 'uav');
        uavAssets.forEach(uav => {
            if (Math.random() < 0.02) { // 2% chance per interval
                createAlert(
                    'low_battery',
                    uav.zone,
                    uav.id,
                    'medium',
                    uav.marker.getLatLng(),
                    {
                        sector: uav.sector,
                        assetType: 'uav',
                        batteryLevel: Math.floor(Math.random() * 20) + 10 // 10-30%
                    }
                );
            }
        });
    }, 60000); // Every minute
}

// Initialize all systems
function initializeDashboard() {
    console.log('Sky Sentinel Dashboard Initialized');
    console.log(`Total Assets: ${assetMarkers.length}`);
    console.log(`Zones Configured: ${Object.keys(zones).length}`);
    
    // Start all monitoring systems
    simulateAlerts();
    simulateRealisticThreats();
    simulateBorderActivity();
    monitorAssetHealth();
    
    // Update clock every second (if function exists)
    if (typeof updateClock === 'function') {
        setInterval(updateClock, 1000);
        updateClock();
    }
    
    // Initial stats update
    updateSectorStats();
}

// Function to open PID details page
function openPIDDetails(pidId, lat, lng) {
    // Generate realistic sensor data
    const sensorData = {
        pidId: pidId,
        lat: lat,
        lng: lng,
        humanDetected: Math.random() > 0.7, // 30% chance of human detection
        pirStatus: Math.random() > 0.2 ? 'Active' : 'Inactive', // 80% chance active
        mmwaveDistance: Math.random() > 0.7 ? (Math.random() * 50 + 10).toFixed(1) : null, // Distance in meters if human detected
        cameraFeed: `camera_feed_${pidId.toLowerCase()}.jpg`,
        lastUpdate: new Date().toLocaleString(),
        batteryLevel: Math.floor(Math.random() * 30 + 70), // 70-100%
        temperature: (Math.random() * 15 + 20).toFixed(1), // 20-35°C
        humidity: Math.floor(Math.random() * 30 + 40) // 40-70%
    };
    
    // Store data in sessionStorage to pass to details page
    sessionStorage.setItem('pidDetailsData', JSON.stringify(sensorData));
    
    // Open details page in new window/tab
    window.open('pid_details.html', '_blank');
}

// Function to open Cable Cam details page
function openCamDetails(camId, lat, lng) {
    // Generate realistic camera data
    const cameraData = {
        camId: camId,
        lat: lat,
        lng: lng,
        isRecording: Math.random() > 0.3, // 70% chance recording
        motionDetected: Math.random() > 0.8, // 20% chance motion detected
        zoomLevel: Math.floor(Math.random() * 10) + 1, // 1-10x zoom
        panAngle: Math.floor(Math.random() * 360), // 0-359 degrees
        tiltAngle: Math.floor(Math.random() * 180) - 90, // -90 to +90 degrees
        nightVision: Math.random() > 0.5, // 50% chance night vision active
        resolution: '4K', // Fixed high resolution
        frameRate: 30,
        storageUsed: Math.floor(Math.random() * 40 + 60), // 60-100%
        lastUpdate: new Date().toLocaleString(),
        batteryLevel: Math.floor(Math.random() * 30 + 70), // 70-100%
        temperature: (Math.random() * 15 + 20).toFixed(1), // 20-35°C
        signalStrength: Math.floor(Math.random() * 30 + 70) // 70-100%
    };
    
    // Store data in sessionStorage to pass to details page
    sessionStorage.setItem('camDetailsData', JSON.stringify(cameraData));
    
    // Open details page in new window/tab
    window.open('cam_details.html', '_blank');
}

// Function to open UAV details page (system status)
function openUAVDetails(uavId, lat, lng) {
    // Generate realistic UAV data
    const uavData = {
        uavId: uavId,
        lat: lat,
        lng: lng,
        isActive: Math.random() > 0.2, // 80% chance active
        flightStatus: Math.random() > 0.7 ? 'In Flight' : 'Docked', // 30% chance in flight
        batteryLevel: Math.floor(Math.random() * 30 + 70), // 70-100%
        flightTime: Math.floor(Math.random() * 120 + 30), // 30-150 minutes
        altitude: Math.floor(Math.random() * 200 + 50), // 50-250 meters
        speed: Math.floor(Math.random() * 40 + 10), // 10-50 km/h
        gpsSignal: Math.floor(Math.random() * 30 + 70), // 70-100%
        temperature: (Math.random() * 15 + 20).toFixed(1), // 20-35°C
        lastUpdate: new Date().toLocaleString(),
        missionStatus: Math.random() > 0.6 ? 'Patrol' : 'Standby',
        dronesAvailable: Math.floor(Math.random() * 3) + 1 // 1-3 drones
    };
    
    // Store data in sessionStorage to pass to system status page
    sessionStorage.setItem('uavDetailsData', JSON.stringify(uavData));
    
    // Open UAV details page in new window/tab
    window.open('uav_details.html', '_blank');
}

// Start dashboard when page loads
window.addEventListener('load', initializeDashboard);

// Handle window resize
window.addEventListener('resize', function() {
    map.invalidateSize();
});

// Keyboard shortcuts
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        document.getElementById('alertDropdown').classList.remove('show');
    }
    
    // Zone selection shortcuts (1-5)
    if (e.key >= '1' && e.key <= '5') {
        const zoneButtons = document.querySelectorAll('.zone-btn');
        const index = parseInt(e.key) - 1;
        if (zoneButtons[index]) {
            zoneButtons[index].click();
        }
    }
    
    // 'A' key for all zones
    if (e.key.toLowerCase() === 'a') {
        document.querySelector('.zone-btn[data-zone="all"]').click();
    }
});