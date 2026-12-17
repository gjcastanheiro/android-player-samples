(function() {
  'use strict';

  var VIDEO_TYPE = 'video/mp4; codecs="avc1.42E01E"';
  var AUDIO_TYPE = 'audio/mp4; codecs="mp4a.40.2"';
  var WIDEVINE = 'com.widevine.alpha';
  var WIDEVINE_EXPERIMENT = 'com.widevine.alpha.experiment';
  var PLAYREADY = 'com.microsoft.playready';
  var PLAYREADY_RECOMMENDATION = 'com.microsoft.playready.recommendation';
  var PLAYREADY_3000 = 'com.microsoft.playready.recommendation.3000';
  var PLAYREADY_HARDWARE = 'com.microsoft.playready.hardware';

  var MATRIX = [
    [WIDEVINE, null, null],
    [WIDEVINE, 'SW_SECURE_CRYPTO', 'SW_SECURE_CRYPTO'],
    [WIDEVINE, 'SW_SECURE_DECODE', 'SW_SECURE_DECODE'],
    [WIDEVINE, 'HW_SECURE_CRYPTO', 'HW_SECURE_CRYPTO'],
    [WIDEVINE, 'HW_SECURE_DECODE', 'HW_SECURE_DECODE'],
    [WIDEVINE, 'HW_SECURE_ALL', 'HW_SECURE_ALL'],
    [WIDEVINE, 'HW_SECURE_ALL', 'SW_SECURE_CRYPTO'],
    [WIDEVINE, 'HW_SECURE_DECODE', 'SW_SECURE_CRYPTO'],
    [WIDEVINE_EXPERIMENT, null, null],
    [WIDEVINE_EXPERIMENT, 'HW_SECURE_ALL', 'HW_SECURE_ALL'],
    [PLAYREADY, null, null],
    [PLAYREADY, '3000', '3000'],
    [PLAYREADY_RECOMMENDATION, null, null],
    [PLAYREADY_RECOMMENDATION, '150', '150'],
    [PLAYREADY_RECOMMENDATION, '2000', '2000'],
    [PLAYREADY_RECOMMENDATION, '3000', '3000'],
    [PLAYREADY_3000, null, null],
    [PLAYREADY_3000, '3000', '3000'],
    [PLAYREADY_HARDWARE, null, null]
  ];

  function errorText(error) {
    if (!error) return 'Unknown error';
    return [error.name, error.message].filter(Boolean).join(': ') || String(error);
  }

  function summarizeCapabilities(capabilities) {
    return (capabilities || []).map(function(capability) {
      return {
        contentType: capability.contentType,
        robustness: capability.robustness || null,
        encryptionScheme: capability.encryptionScheme || null
      };
    });
  }

  function requestOne(keySystem, videoRobustness, audioRobustness) {
    var videoCapability = { contentType: VIDEO_TYPE };
    var audioCapability = { contentType: AUDIO_TYPE };
    if (videoRobustness !== null) videoCapability.robustness = videoRobustness;
    if (audioRobustness !== null) audioCapability.robustness = audioRobustness;

    var result = {
      keySystem: keySystem,
      requestedVideoRobustness: videoRobustness,
      requestedAudioRobustness: audioRobustness,
      accepted: false,
      returned: null,
      error: null
    };

    return navigator.requestMediaKeySystemAccess(keySystem, [{
      initDataTypes: ['cenc'],
      videoCapabilities: [videoCapability],
      audioCapabilities: [audioCapability]
    }]).then(function(access) {
      result.accepted = true;
      var returned = access.getConfiguration();
      result.returned = {
        initDataTypes: returned.initDataTypes || [],
        videoCapabilities: summarizeCapabilities(returned.videoCapabilities),
        audioCapabilities: summarizeCapabilities(returned.audioCapabilities),
        sessionTypes: returned.sessionTypes || []
      };
      return result;
    }).catch(function(error) {
      result.error = errorText(error);
      return result;
    });
  }

  function probeMediaKeys(keySystem) {
    var result = { keySystem: keySystem, accepted: false, mediaKeysCreated: false, hdcp: {}, error: null };
    return navigator.requestMediaKeySystemAccess(keySystem, [{
      initDataTypes: ['cenc'],
      videoCapabilities: [{ contentType: VIDEO_TYPE }],
      audioCapabilities: [{ contentType: AUDIO_TYPE }]
    }]).then(function(access) {
      result.accepted = true;
      return access.createMediaKeys().then(function(mediaKeys) {
        result.mediaKeysCreated = true;
        result.mediaKeysClass = mediaKeys.constructor && mediaKeys.constructor.name || null;
        if (typeof mediaKeys.getStatusForPolicy !== 'function') {
          result.hdcp = { unsupported: 'MediaKeys.getStatusForPolicy is not a function' };
          return result;
        }
        var versions = ['1.0', '1.1', '1.4', '2.2'];
        return versions.reduce(function(chain, version) {
          return chain.then(function() {
            return mediaKeys.getStatusForPolicy({ minHdcpVersion: version }).then(function(status) {
              result.hdcp[version] = status;
            }).catch(function(error) {
              result.hdcp[version] = { error: errorText(error) };
            });
          });
        }, Promise.resolve()).then(function() { return result; });
      });
    }).catch(function(error) {
      result.error = errorText(error);
      return result;
    });
  }

  function getEnvironment(player) {
    var video = player && player.el() && player.el().querySelector('video');
    var env = {
      capturedAt: new Date().toISOString(),
      href: location.href,
      secureContext: window.isSecureContext,
      userAgent: navigator.userAgent,
      platform: navigator.platform || null,
      vendor: navigator.vendor || null,
      language: navigator.language || null,
      mediaSource: 'MediaSource' in window,
      requestMediaKeySystemAccess: typeof navigator.requestMediaKeySystemAccess === 'function',
      mediaCapabilities: Boolean(navigator.mediaCapabilities),
      player: {
        id: player && player.id ? player.id() : null,
        version: player && (player.bcPlayerVersion || (player.playerInfo && player.playerInfo.version)) || null,
        videoWidth: video ? video.videoWidth : null,
        videoHeight: video ? video.videoHeight : null,
        currentTime: video ? video.currentTime : null,
        paused: video ? video.paused : null,
        readyState: video ? video.readyState : null,
        keySystem: video ? (video.keySystem || null) : null,
        error: player && player.error ? player.error() : null,
        currentSource: player && player.currentSource ? player.currentSource().src || null : null
      }
    };

    if (navigator.userAgentData) {
      env.userAgentData = {
        brands: navigator.userAgentData.brands,
        mobile: navigator.userAgentData.mobile,
        platform: navigator.userAgentData.platform
      };
      if (navigator.userAgentData.getHighEntropyValues) {
        try {
          env.userAgentHighEntropy = navigator.userAgentData.getHighEntropyValues([
            'architecture', 'bitness', 'platformVersion', 'uaFullVersion', 'fullVersionList'
          ]);
        } catch (error) {
          env.userAgentHighEntropyError = errorText(error);
        }
      }
    }

    try {
      var gl = document.createElement('canvas').getContext('webgl');
      var debug = gl && gl.getExtension('WEBGL_debug_renderer_info');
      env.webgl = gl ? {
        vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
      } : null;
    } catch (error) {
      env.webglError = errorText(error);
    }
    return env;
  }

  function runProbe(player) {
    var result = {
      schema: 'windows-drm-probe-plugin-v1',
      environment: null,
      requests: [],
      mediaKeys: []
    };
    var envPromise = getEnvironment(player);
    if (envPromise && typeof envPromise.then === 'function') {
      return envPromise.then(function(env) {
        result.environment = env;
        return runRequests(result, player);
      });
    }
    result.environment = envPromise;
    return runRequests(result, player);
  }

  function runRequests(result, player) {
    return MATRIX.reduce(function(chain, row) {
      return chain.then(function() {
        return requestOne(row[0], row[1], row[2]).then(function(item) {
          result.requests.push(item);
        });
      });
    }, Promise.resolve()).then(function() {
      var systems = [WIDEVINE, PLAYREADY, PLAYREADY_RECOMMENDATION, PLAYREADY_3000];
      return systems.reduce(function(chain, keySystem) {
        return chain.then(function() {
          return probeMediaKeys(keySystem).then(function(item) {
            result.mediaKeys.push(item);
          });
        });
      }, Promise.resolve());
    }).then(function() {
      return result;
    });
  }

  function createPanel(player, options) {
    var panel = document.createElement('div');
    panel.id = 'drm-capability-probe-panel';
    panel.style.cssText = [
      'position:fixed', 'top:12px', 'right:12px', 'z-index:2147483647',
      'width:min(430px, calc(100vw - 24px))', 'max-height:calc(100vh - 24px)',
      'overflow:auto', 'box-sizing:border-box', 'padding:14px',
      'background:#ffffff', 'color:#172033', 'border:1px solid #aeb8cb',
      'border-radius:8px', 'box-shadow:0 4px 18px rgba(0,0,0,.28)',
      'font:13px/1.4 system-ui, sans-serif'
    ].join(';');

    var title = document.createElement('div');
    title.textContent = 'Windows DRM capability probe';
    title.style.cssText = 'font-size:16px;font-weight:700;margin-bottom:6px';

    var note = document.createElement('div');
    note.textContent = 'This runs locally. Nothing is uploaded. Click Run probe, then Download JSON. Use a normal Chrome or Edge window on real hardware.';
    note.style.cssText = 'margin-bottom:10px;color:#46536a';

    var label = document.createElement('input');
    label.type = 'text';
    label.placeholder = 'Optional label: display / browser / machine';
    label.style.cssText = 'box-sizing:border-box;width:100%;padding:7px;margin-bottom:8px;border:1px solid #aeb8cb;border-radius:4px;font:inherit';

    var controls = document.createElement('div');
    controls.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px';

    var run = document.createElement('button');
    run.type = 'button';
    run.textContent = 'Run probe';
    run.style.cssText = 'padding:7px 10px;border:0;border-radius:4px;background:#164f9e;color:#fff;font:inherit;cursor:pointer';

    var download = document.createElement('button');
    download.type = 'button';
    download.textContent = 'Download JSON';
    download.disabled = true;
    download.style.cssText = 'padding:7px 10px;border:0;border-radius:4px;background:#e7ecf5;color:#172033;font:inherit;cursor:pointer';

    var status = document.createElement('div');
    status.textContent = 'Not run yet.';
    status.style.cssText = 'font-weight:600;margin-bottom:8px';

    var summary = document.createElement('div');
    summary.style.cssText = 'font-size:12px;margin-bottom:8px';

    var output = document.createElement('pre');
    output.textContent = '{}';
    output.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;background:#101725;color:#eef3fc;padding:10px;border-radius:5px;font-size:11px;max-height:280px;overflow:auto';

    controls.appendChild(run);
    controls.appendChild(download);
    panel.appendChild(title);
    panel.appendChild(note);
    panel.appendChild(label);
    panel.appendChild(controls);
    panel.appendChild(status);
    panel.appendChild(summary);
    panel.appendChild(output);
    document.body.appendChild(panel);

    var lastResult = null;
    run.addEventListener('click', function() {
      run.disabled = true;
      download.disabled = true;
      status.textContent = 'Probing...';
      runProbe(player).then(function(result) {
        if (result.environment && result.environment.userAgentHighEntropy &&
            typeof result.environment.userAgentHighEntropy.then === 'function') {
          return result.environment.userAgentHighEntropy.then(function(values) {
            result.environment.userAgentHighEntropy = values;
            return result;
          });
        }
        return result;
      }).then(function(result) {
        result.environment.label = label.value.trim() || null;
        lastResult = result;
        output.textContent = JSON.stringify(result, null, 2);
        var accepted = result.requests.filter(function(item) { return item.accepted; });
        summary.textContent = 'Accepted ' + accepted.length + ' of ' + result.requests.length + ' requests: ' +
          accepted.map(function(item) {
            return item.keySystem + ' [' + (item.requestedVideoRobustness || 'default') + ']';
          }).join(', ');
        status.textContent = 'Finished';
        run.disabled = false;
        download.disabled = false;
      }).catch(function(error) {
        status.textContent = 'Stopped: ' + errorText(error);
        run.disabled = false;
      });
    });

    download.addEventListener('click', function() {
      if (!lastResult) return;
      var blob = new Blob([JSON.stringify(lastResult, null, 2) + '\n'], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      var stamp = new Date().toISOString().replace(/[:.]/g, '-');
      link.href = url;
      link.download = 'windows-drm-player-probe-' + stamp + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    });

    if (options && options.autoRun) {
      run.click();
    }
  }

  videojs.registerPlugin('drmCapabilityProbe', function(options) {
    var player = this;
    player.ready(function() {
      if (document.getElementById('drm-capability-probe-panel')) return;
      createPanel(player, options || {});
    });
  });
})();
