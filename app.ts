import Homey from 'homey';

class JsonDeviceApp extends Homey.App {
  async onInit(): Promise<void> {
    this.log('JSON Device started');
  }
}

module.exports = JsonDeviceApp;
