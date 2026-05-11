'use strict';

const crypto = require('crypto');

// Legacy key — kept for backward compat (treated as secret key)
function generateApiKey() {
  return `aise_${crypto.randomBytes(24).toString('hex')}`;
}

function generateSecretKey() {
  return `aise_sec_${crypto.randomBytes(24).toString('hex')}`;
}

function generatePublishedKey() {
  return `aise_pub_${crypto.randomBytes(24).toString('hex')}`;
}

function hashApiKey(apiKey) {
  return crypto.createHash('sha256').update(apiKey).digest('hex');
}

// Returns 'secret' | 'published' | 'unknown'
function getKeyType(apiKey) {
  if (typeof apiKey !== 'string') return 'unknown';
  if (apiKey.startsWith('aise_sec_')) return 'secret';
  if (apiKey.startsWith('aise_pub_')) return 'published';
  return 'unknown'; // legacy aise_ keys — treated as secret
}

module.exports = {
  generateApiKey,
  generateSecretKey,
  generatePublishedKey,
  hashApiKey,
  getKeyType,
};
