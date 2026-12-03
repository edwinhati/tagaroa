import { Inject, Injectable } from "@nestjs/common";

import {
  NETWORK_DIRECTORY,
  type NetworkDirectory,
} from "../domain/network-directory.port";
import {
  NETWORK_ACCESS,
  type NetworkAccessRepository,
} from "../domain/repositories/network-access.repository";

/** What the admin console reads about network access. */
@Injectable()
export class NetworkAccessQueries {
  constructor(
    @Inject(NETWORK_DIRECTORY) private readonly directory: NetworkDirectory,
    @Inject(NETWORK_ACCESS)
    private readonly repository: NetworkAccessRepository,
  ) {}

  async status() {
    return {
      configured: this.directory.configured,
      ...(await this.repository.status()),
    };
  }

  groups() {
    return this.directory.groups();
  }

  assignments() {
    return this.repository.assignments();
  }
}
