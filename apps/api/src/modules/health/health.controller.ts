import {
  Controller,
  Get,
  Header,
  Headers,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { apiTraffic, monitoringTokenMatches } from '../../common/metrics/api-traffic';
import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly healthService: HealthService,
    private readonly config: ConfigService,
  ) {}

  /**
   * 29.272: request counters for the internal monitor. Requires the
   * MONITORING_TOKEN header; without a configured token it does not exist.
   */
  @Get('traffic')
  @Header('Cache-Control', 'no-store')
  getTraffic(@Headers('x-monitoring-token') token: unknown) {
    if (!monitoringTokenMatches(this.config.get<string>('MONITORING_TOKEN'), token)) {
      throw new NotFoundException();
    }
    return apiTraffic();
  }

  @Get()
  getHealth() {
    return {
      status: 'ok',
      service: 'kurvenfunk-api',
    };
  }

  @Get('live')
  getLiveness() {
    return {
      status: 'ok',
      service: 'kurvenfunk-api',
    };
  }

  @Get('ready')
  async getReadiness() {
    const result = await this.healthService.checkReadiness();

    if (result.status !== 'ok') {
      throw new ServiceUnavailableException(result);
    }

    return result;
  }
}
